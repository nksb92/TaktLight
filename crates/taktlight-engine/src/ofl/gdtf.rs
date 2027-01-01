//! On-the-fly GDTF (`.gdtf`, DIN SPEC 15800) archive -> Open Fixture Library (OFL) `.json` converter.
//!
//! Unpacks `description.xml` from a `.gdtf` ZIP archive with zip-bomb/path-traversal guards,
//! converts CIE 1931 `x,y,Y` wheel colors to sRGB hex, resolves 8-bit & 16-bit `DMXChannel`
//! offsets, and emits schema-valid OFL JSON.

use std::collections::BTreeMap;
use std::io::{Cursor, Read};

use quick_xml::events::Event;
use quick_xml::Reader;
use serde_json::{json, Map, Value};
use zip::ZipArchive;

use super::library::validate_and_parse_ofl;
use super::model::{OflFixtureDefinition, OflShutterEffect};
use super::validator::OFL_SCHEMA_BASE_URL;

const MAX_DESCRIPTION_XML_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct ConvertedGdtfFixture {
    pub manufacturer: String,
    pub name: String,
    pub raw_json: String,
    pub definition: OflFixtureDefinition,
}

#[derive(Debug, Clone, Default)]
struct GdtfWheelSlot {
    name: String,
    color_hex: Option<String>,
}

#[derive(Debug, Clone, Default)]
struct GdtfChannelSet {
    name: String,
    dmx_from: u8,
}

#[derive(Debug, Clone, Default)]
struct GdtfDmxChannel {
    offsets: Vec<usize>,
    default_byte: u8,
    attribute: String,
    wheel_ref: Option<String>,
    channel_sets: Vec<GdtfChannelSet>,
}

#[derive(Debug, Clone, Default)]
struct GdtfMode {
    name: String,
    channels: Vec<GdtfDmxChannel>,
}

/// Convert GDTF CIE 1931 `x,y,Y` (e.g. `"0.640000,0.330000,21.260000"`) into `#RRGGBB`.
pub fn cie_xyy_to_srgb_hex(raw: &str) -> Option<String> {
    let parts: Vec<f64> = raw
        .split(',')
        .map(|s| s.trim().parse::<f64>())
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    if parts.len() < 3 {
        return None;
    }
    let x = parts[0];
    let y = parts[1];
    let big_y = (parts[2] / 100.0).clamp(0.0, 1.0);
    if !x.is_finite() || !y.is_finite() || y <= 1e-6 {
        return Some("#FFFFFF".to_string());
    }
    let big_x = (x * big_y) / y;
    let big_z = ((1.0 - x - y) * big_y) / y;

    // XYZ (D65) -> linear sRGB
    let mut r = 3.2406 * big_x - 1.5372 * big_y - 0.4986 * big_z;
    let mut g = -0.9689 * big_x + 1.8758 * big_y + 0.0415 * big_z;
    let mut b = 0.0557 * big_x - 0.2040 * big_y + 1.0570 * big_z;

    let max_c = r.max(g).max(b);
    if max_c > 1.0 {
        r /= max_c;
        g /= max_c;
        b /= max_c;
    }

    let gamma = |c: f64| -> u8 {
        let clamped = c.clamp(0.0, 1.0);
        let encoded = if clamped <= 0.0031308 {
            12.92 * clamped
        } else {
            1.055 * clamped.powf(1.0 / 2.4) - 0.055
        };
        (encoded.clamp(0.0, 1.0) * 255.0).round() as u8
    };

    Some(format!("#{:02X}{:02X}{:02X}", gamma(r), gamma(g), gamma(b)))
}

fn parse_gdtf_dmx_value(raw: &str) -> u8 {
    let trimmed = raw.trim();
    if let Some((num_str, bytes_str)) = trimmed.split_once('/') {
        let num = num_str.trim().parse::<u64>().unwrap_or(0);
        let byte_count = bytes_str
            .trim()
            .trim_end_matches('s')
            .parse::<u32>()
            .unwrap_or(1)
            .clamp(1, 4);
        if byte_count <= 1 {
            num.min(255) as u8
        } else {
            let shift = (byte_count - 1) * 8;
            ((num >> shift) & 0xFF) as u8
        }
    } else {
        trimmed.parse::<u8>().unwrap_or(0)
    }
}

fn parse_gdtf_offsets(raw: &str) -> Vec<usize> {
    raw.split(',')
        .filter_map(|part| {
            let trimmed = part.trim();
            if trimmed.eq_ignore_ascii_case("None") || trimmed.is_empty() {
                None
            } else {
                trimmed.parse::<usize>().ok().filter(|&n| n >= 1)
            }
        })
        .collect()
}

fn parse_description_xml(
    xml: &str,
) -> Result<
    (
        String,
        String,
        String,
        BTreeMap<String, Vec<GdtfWheelSlot>>,
        Vec<GdtfMode>,
    ),
    String,
> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut manufacturer = String::new();
    let mut name = String::new();
    let mut short_name = String::new();
    let mut wheels: BTreeMap<String, Vec<GdtfWheelSlot>> = BTreeMap::new();
    let mut modes: Vec<GdtfMode> = Vec::new();

    let mut cur_wheel: Option<(String, Vec<GdtfWheelSlot>)> = None;
    let mut cur_mode: Option<GdtfMode> = None;
    let mut cur_dmx_ch: Option<GdtfDmxChannel> = None;

    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let is_empty = matches!(reader.buffer_position(), _) && false;
                let _ = is_empty;
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_string();
                let mut attrs: BTreeMap<String, String> = BTreeMap::new();
                for attr in e.attributes().flatten() {
                    let k = String::from_utf8_lossy(attr.key.as_ref()).to_string();
                    let v = attr.unescape_value().unwrap_or_default().to_string();
                    attrs.insert(k, v);
                }

                match tag.as_str() {
                    "FixtureType" => {
                        if let Some(m) = attrs.get("Manufacturer") {
                            manufacturer = m.clone();
                        }
                        if let Some(n) = attrs.get("Name") {
                            name = n.clone();
                        }
                        if let Some(s) = attrs.get("ShortName") {
                            short_name = s.clone();
                        }
                    }
                    "Wheel" => {
                        let wname = attrs
                            .get("Name")
                            .cloned()
                            .unwrap_or_else(|| "Wheel".to_string());
                        cur_wheel = Some((wname, Vec::new()));
                    }
                    "Slot" => {
                        if let Some((_, slots)) = cur_wheel.as_mut() {
                            let sname = attrs
                                .get("Name")
                                .cloned()
                                .unwrap_or_else(|| format!("Slot {}", slots.len() + 1));
                            let color_hex = attrs.get("Color").and_then(|c| cie_xyy_to_srgb_hex(c));
                            slots.push(GdtfWheelSlot {
                                name: sname,
                                color_hex,
                            });
                        }
                    }
                    "DMXMode" => {
                        let mname = attrs
                            .get("Name")
                            .cloned()
                            .unwrap_or_else(|| format!("Mode {}", modes.len() + 1));
                        cur_mode = Some(GdtfMode {
                            name: mname,
                            channels: Vec::new(),
                        });
                    }
                    "DMXChannel" if cur_mode.is_some() => {
                        let offsets = attrs
                            .get("Offset")
                            .map(|o| parse_gdtf_offsets(o))
                            .unwrap_or_default();
                        let default_byte = attrs
                            .get("Default")
                            .map(|d| parse_gdtf_dmx_value(d))
                            .unwrap_or(0);
                        cur_dmx_ch = Some(GdtfDmxChannel {
                            offsets,
                            default_byte,
                            attribute: String::new(),
                            wheel_ref: None,
                            channel_sets: Vec::new(),
                        });
                    }
                    "LogicalChannel" => {
                        if let Some(ch) = cur_dmx_ch.as_mut() {
                            if ch.attribute.is_empty() {
                                if let Some(attr_name) = attrs.get("Attribute") {
                                    ch.attribute = attr_name.clone();
                                }
                            }
                        }
                    }
                    "ChannelFunction" => {
                        if let Some(ch) = cur_dmx_ch.as_mut() {
                            if ch.attribute.is_empty() {
                                if let Some(attr_name) = attrs.get("Attribute") {
                                    ch.attribute = attr_name.clone();
                                }
                            }
                            if ch.wheel_ref.is_none() {
                                if let Some(w) = attrs.get("Wheel").filter(|s| !s.trim().is_empty())
                                {
                                    ch.wheel_ref = Some(w.clone());
                                }
                            }
                            if ch.default_byte == 0 {
                                if let Some(d) = attrs.get("Default") {
                                    ch.default_byte = parse_gdtf_dmx_value(d);
                                }
                            }
                        }
                    }
                    "ChannelSet" => {
                        if let Some(ch) = cur_dmx_ch.as_mut() {
                            let sname = attrs.get("Name").cloned().unwrap_or_default();
                            let dmx_from = attrs
                                .get("DMXFrom")
                                .map(|d| parse_gdtf_dmx_value(d))
                                .unwrap_or(0);
                            ch.channel_sets.push(GdtfChannelSet {
                                name: sname,
                                dmx_from,
                            });
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_string();
                match tag.as_str() {
                    "Wheel" => {
                        if let Some((wname, slots)) = cur_wheel.take() {
                            if !slots.is_empty() {
                                wheels.insert(wname, slots);
                            }
                        }
                    }
                    "DMXChannel" => {
                        if let (Some(mode), Some(ch)) = (cur_mode.as_mut(), cur_dmx_ch.take()) {
                            if !ch.offsets.is_empty() {
                                mode.channels.push(ch);
                            }
                        }
                    }
                    "DMXMode" => {
                        if let Some(mode) = cur_mode.take() {
                            if !mode.channels.is_empty() {
                                modes.push(mode);
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(err) => return Err(format!("GDTF description.xml parse error: {err}")),
            _ => {}
        }
        buf.clear();
    }

    if name.trim().is_empty() {
        return Err("GDTF description.xml missing FixtureType Name".to_string());
    }
    if modes.is_empty() {
        return Err(format!(
            "GDTF fixture '{name}' contains no usable DMXMode entries"
        ));
    }

    Ok((manufacturer, name, short_name, wheels, modes))
}

fn map_gdtf_attribute(attr: &str) -> (&'static str, Option<&'static str>) {
    let a = attr.trim();
    match a {
        "Dimmer" => ("Intensity", None),
        "ColorAdd_R" | "ColorRGB_Red" => ("ColorIntensity", Some("Red")),
        "ColorAdd_G" | "ColorRGB_Green" => ("ColorIntensity", Some("Green")),
        "ColorAdd_B" | "ColorRGB_Blue" => ("ColorIntensity", Some("Blue")),
        "ColorAdd_W" => ("ColorIntensity", Some("White")),
        "ColorAdd_WW" => ("ColorIntensity", Some("Warm White")),
        "ColorAdd_CW" => ("ColorIntensity", Some("Cold White")),
        "ColorAdd_RY" | "ColorAdd_A" => ("ColorIntensity", Some("Amber")),
        "ColorAdd_UV" => ("ColorIntensity", Some("UV")),
        "ColorAdd_GY" | "ColorAdd_L" => ("ColorIntensity", Some("Lime")),
        "ColorAdd_C" | "ColorSub_C" => ("ColorIntensity", Some("Cyan")),
        "ColorAdd_M" | "ColorSub_M" => ("ColorIntensity", Some("Magenta")),
        "ColorAdd_Y" | "ColorSub_Y" => ("ColorIntensity", Some("Yellow")),
        "Pan" => ("Pan", None),
        "Tilt" => ("Tilt", None),
        "Zoom" => ("Zoom", None),
        "Focus1" | "Focus" => ("Focus", None),
        "Iris" => ("Iris", None),
        "Frost1" | "Frost" => ("Frost", None),
        "Prism1" | "Prism" => ("Prism", None),
        "Prism1PosRotate" | "Prism1Pos" => ("PrismRotation", None),
        "Gobo1PosRotate" | "Gobo2PosRotate" => ("WheelRotation", None),
        s if s.starts_with("Shutter") || s.starts_with("Strobe") => ("ShutterStrobe", None),
        s if s.starts_with("Color")
            && !s.starts_with("ColorAdd_")
            && !s.starts_with("ColorSub_") =>
        {
            ("WheelSlot", None)
        }
        s if s.starts_with("Gobo") => ("WheelSlot", None),
        "NoFeature" => ("NoFunction", None),
        _ => ("Generic", None),
    }
}

fn build_gdtf_channel_json(
    ch: &GdtfDmxChannel,
    fine_alias: Option<&str>,
    gdtf_wheels: &BTreeMap<String, Vec<GdtfWheelSlot>>,
    ofl_wheels: &mut BTreeMap<String, Value>,
) -> Value {
    let mut obj = Map::new();
    obj.insert("defaultValue".to_string(), json!(ch.default_byte));
    if let Some(fine) = fine_alias {
        obj.insert("fineChannelAliases".to_string(), json!([fine]));
    }

    let (cap_type, color) = map_gdtf_attribute(&ch.attribute);
    if cap_type == "ColorIntensity" {
        if let Some(col) = color {
            obj.insert(
                "capability".to_string(),
                json!({ "type": "ColorIntensity", "color": col }),
            );
            return Value::Object(obj);
        }
    }

    if cap_type == "ShutterStrobe" {
        if ch.channel_sets.len() > 1 {
            let mut sets = ch.channel_sets.clone();
            sets.sort_by_key(|s| s.dmx_from);
            let mut caps = Vec::new();
            for (idx, set) in sets.iter().enumerate() {
                let start = set.dmx_from;
                let end = if idx + 1 < sets.len() {
                    sets[idx + 1].dmx_from.saturating_sub(1).max(start)
                } else {
                    255
                };
                let l = set.name.to_ascii_lowercase();
                let eff = if l.contains("close") || l.contains("blackout") {
                    OflShutterEffect::Closed
                } else if l.contains("open") {
                    OflShutterEffect::Open
                } else {
                    OflShutterEffect::Strobe
                };
                let mut c = json!({
                    "dmxRange": [start, end],
                    "type": "ShutterStrobe",
                    "shutterEffect": eff
                });
                if eff == OflShutterEffect::Strobe {
                    c["speedStart"] = json!("1Hz");
                    c["speedEnd"] = json!("20Hz");
                }
                caps.push(c);
            }
            obj.insert("capabilities".to_string(), Value::Array(caps));
            return Value::Object(obj);
        }
        obj.insert(
            "capabilities".to_string(),
            json!([
                { "dmxRange": [0, 9], "type": "ShutterStrobe", "shutterEffect": "Open" },
                { "dmxRange": [10, 255], "type": "ShutterStrobe", "shutterEffect": "Strobe", "speedStart": "1Hz", "speedEnd": "20Hz" }
            ]),
        );
        return Value::Object(obj);
    }

    if cap_type == "WheelSlot" {
        if let Some(w_ref) = ch.wheel_ref.as_deref() {
            if let Some(gdtf_slots) = gdtf_wheels.get(w_ref) {
                let is_gobo = ch.attribute.starts_with("Gobo");
                let ofl_slots: Vec<Value> = gdtf_slots
                    .iter()
                    .map(|slot| {
                        let is_open = slot.name.to_ascii_lowercase().contains("open");
                        if is_open {
                            json!({ "type": "Open", "name": slot.name })
                        } else if is_gobo {
                            json!({ "type": "Gobo", "name": slot.name })
                        } else {
                            json!({
                                "type": "Color",
                                "name": slot.name,
                                "colors": [slot.color_hex.clone().unwrap_or_else(|| "#FFFFFF".to_string())]
                            })
                        }
                    })
                    .collect();
                ofl_wheels.insert(w_ref.to_string(), json!({ "slots": ofl_slots }));

                let count = gdtf_slots.len().max(1);
                let step = (256 / count).max(1);
                let caps: Vec<Value> = (0..count)
                    .map(|i| {
                        let start = (i * step).min(255) as u8;
                        let end = if i + 1 == count {
                            255u8
                        } else {
                            ((i + 1) * step - 1).min(255) as u8
                        };
                        json!({
                            "dmxRange": [start, end],
                            "type": "WheelSlot",
                            "wheel": w_ref,
                            "slotNumber": i + 1
                        })
                    })
                    .collect();
                obj.insert("capabilities".to_string(), Value::Array(caps));
                return Value::Object(obj);
            }
        }
    }

    obj.insert("capability".to_string(), json!({ "type": cap_type }));
    Value::Object(obj)
}

/// Convert raw GDTF `description.xml` text into a schema-validated TaktLight OFL JSON fixture.
pub fn convert_gdtf_description_xml_to_ofl(xml: &str) -> Result<ConvertedGdtfFixture, String> {
    let (manufacturer, name, short_name, gdtf_wheels, modes) = parse_description_xml(xml)?;

    let mut ofl_wheels: BTreeMap<String, Value> = BTreeMap::new();
    let mut available_channels = Map::new();
    let mut modes_json = Vec::new();
    let mut has_pan_tilt = false;
    let mut has_color = false;
    let mut has_strobe = false;

    for (mode_idx, mode) in modes.iter().enumerate() {
        let max_offset = mode
            .channels
            .iter()
            .flat_map(|c| c.offsets.iter().copied())
            .max()
            .unwrap_or(0);
        if max_offset == 0 || max_offset > 512 {
            continue;
        }
        let mut slots: Vec<Value> = vec![Value::Null; max_offset];
        for (ch_idx, ch) in mode.channels.iter().enumerate() {
            let base_label = if ch.attribute.trim().is_empty() {
                format!("Channel {}", ch.offsets[0])
            } else {
                ch.attribute.trim().to_string()
            };
            if base_label == "Pan" || base_label == "Tilt" {
                has_pan_tilt = true;
            }
            if base_label.starts_with("Color") {
                has_color = true;
            }
            if base_label.starts_with("Shutter") || base_label.starts_with("Strobe") {
                has_strobe = true;
            }

            let unique_name = if mode_idx == 0 && !available_channels.contains_key(&base_label) {
                base_label.clone()
            } else {
                let candidate = format!("{base_label} (M{}#{})", mode_idx + 1, ch_idx + 1);
                if available_channels.contains_key(&base_label) {
                    candidate
                } else {
                    base_label.clone()
                }
            };

            let fine_alias = if ch.offsets.len() >= 2 {
                Some(format!("{unique_name} fine"))
            } else {
                None
            };

            available_channels.insert(
                unique_name.clone(),
                build_gdtf_channel_json(ch, fine_alias.as_deref(), &gdtf_wheels, &mut ofl_wheels),
            );

            let coarse_idx = ch.offsets[0] - 1;
            slots[coarse_idx] = Value::String(unique_name);
            if let (Some(&fine_off), Some(fine_name)) = (ch.offsets.get(1), fine_alias) {
                if fine_off >= 1 && fine_off <= max_offset {
                    slots[fine_off - 1] = Value::String(fine_name);
                }
            }
        }

        modes_json.push(json!({
            "name": mode.name,
            "shortName": format!("{max_offset}ch"),
            "channels": slots
        }));
    }

    if modes_json.is_empty() {
        return Err(format!(
            "GDTF fixture '{name}' had no valid DMX channel offsets"
        ));
    }

    let category = if has_pan_tilt {
        "Moving Head"
    } else if has_color {
        "Color Changer"
    } else if has_strobe {
        "Strobe"
    } else {
        "Dimmer"
    };

    let display_name = if manufacturer.trim().is_empty()
        || name
            .to_ascii_lowercase()
            .starts_with(&manufacturer.to_ascii_lowercase())
    {
        name.trim().to_string()
    } else {
        format!("{} {}", manufacturer.trim(), name.trim())
    };
    let resolved_short = if short_name.trim().is_empty() {
        name.trim().to_string()
    } else {
        short_name.trim().to_string()
    };

    let mut root = Map::new();
    root.insert(
        "$schema".to_string(),
        json!(format!("{OFL_SCHEMA_BASE_URL}fixture.json")),
    );
    root.insert("name".to_string(), json!(display_name));
    root.insert("shortName".to_string(), json!(resolved_short));
    root.insert("categories".to_string(), json!([category]));
    root.insert(
        "meta".to_string(),
        json!({
            "authors": ["GDTF Import"],
            "createDate": "2026-01-01",
            "lastModifyDate": "2026-01-01"
        }),
    );
    if !ofl_wheels.is_empty() {
        root.insert("wheels".to_string(), json!(ofl_wheels));
    }
    root.insert(
        "availableChannels".to_string(),
        Value::Object(available_channels),
    );
    root.insert("modes".to_string(), Value::Array(modes_json));

    let raw_json = serde_json::to_string_pretty(&Value::Object(root))
        .map_err(|e| format!("failed to serialize converted GDTF fixture: {e}"))?;

    let (definition, _modes) = validate_and_parse_ofl(&raw_json).map_err(|issues| {
        let msgs: Vec<String> = issues
            .iter()
            .map(|i| format!("{}: {}", i.instance_path, i.message))
            .collect();
        format!("converted GDTF failed OFL validation: {}", msgs.join("; "))
    })?;

    Ok(ConvertedGdtfFixture {
        manufacturer,
        name: display_name,
        raw_json,
        definition,
    })
}

/// Convert a binary `.gdtf` ZIP archive into a schema-validated TaktLight OFL JSON fixture.
pub fn convert_gdtf_bytes_to_ofl(bytes: &[u8]) -> Result<ConvertedGdtfFixture, String> {
    let cursor = Cursor::new(bytes);
    let mut archive =
        ZipArchive::new(cursor).map_err(|e| format!("invalid .gdtf ZIP archive: {e}"))?;

    let mut xml_content = None;
    for i in 0..archive.len() {
        let file = archive
            .by_index(i)
            .map_err(|e| format!("failed reading .gdtf entry: {e}"))?;
        let entry_name = file.name().replace('\\', "/");
        if entry_name.contains("..") {
            return Err("rejected .gdtf archive containing path traversal entry".to_string());
        }
        if entry_name.eq_ignore_ascii_case("description.xml")
            || entry_name
                .rsplit('/')
                .next()
                .is_some_and(|base| base.eq_ignore_ascii_case("description.xml"))
        {
            if file.size() > MAX_DESCRIPTION_XML_BYTES {
                return Err("GDTF description.xml exceeds 16 MiB safety limit".to_string());
            }
            let mut limited = file.take(MAX_DESCRIPTION_XML_BYTES + 1);
            let mut text = String::new();
            limited
                .read_to_string(&mut text)
                .map_err(|e| format!("failed reading description.xml: {e}"))?;
            if text.len() as u64 > MAX_DESCRIPTION_XML_BYTES {
                return Err("GDTF description.xml exceeds 16 MiB safety limit".to_string());
            }
            xml_content = Some(text);
            break;
        }
    }

    let xml =
        xml_content.ok_or_else(|| "GDTF archive does not contain description.xml".to_string())?;
    convert_gdtf_description_xml_to_ofl(&xml)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ofl::expander::{expand_all_modes, ChannelRole};
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    const SAMPLE_GDTF_XML: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<GDTF DataVersion="1.2">
  <FixtureType Name="Pointe Pro" ShortName="Pointe" Manufacturer="Robe">
    <Wheels>
      <Wheel Name="ColorWheel1">
        <Slot Name="Open" Color="0.312700,0.329000,100.000000"/>
        <Slot Name="Deep Red" Color="0.640000,0.330000,21.260000"/>
        <Slot Name="Pure Blue" Color="0.150000,0.060000,7.220000"/>
      </Wheel>
    </Wheels>
    <DMXModes>
      <DMXMode Name="10ch Standard">
        <DMXChannels>
          <DMXChannel Offset="1,2" Default="128/1">
            <LogicalChannel Attribute="Pan"/>
          </DMXChannel>
          <DMXChannel Offset="3,4" Default="128/1">
            <LogicalChannel Attribute="Tilt"/>
          </DMXChannel>
          <DMXChannel Offset="5" Default="0/1">
            <LogicalChannel Attribute="Dimmer"/>
          </DMXChannel>
          <DMXChannel Offset="6" Default="0/1">
            <LogicalChannel Attribute="Color1">
              <ChannelFunction Attribute="Color1" Wheel="ColorWheel1"/>
            </LogicalChannel>
          </DMXChannel>
          <DMXChannel Offset="7" Default="0/1">
            <LogicalChannel Attribute="Zoom"/>
          </DMXChannel>
          <DMXChannel Offset="8" Default="0/1">
            <LogicalChannel Attribute="Focus1"/>
          </DMXChannel>
          <DMXChannel Offset="9" Default="0/1">
            <LogicalChannel Attribute="Shutter1">
              <ChannelFunction Attribute="Shutter1">
                <ChannelSet Name="Closed" DMXFrom="0/1"/>
                <ChannelSet Name="Open" DMXFrom="10/1"/>
                <ChannelSet Name="Strobe" DMXFrom="30/1"/>
              </ChannelFunction>
            </LogicalChannel>
          </DMXChannel>
          <DMXChannel Offset="10" Default="0/1">
            <LogicalChannel Attribute="Prism1"/>
          </DMXChannel>
        </DMXChannels>
      </DMXMode>
    </DMXModes>
  </FixtureType>
</GDTF>"#;

    #[test]
    fn converts_gdtf_zip_archive_with_16bit_pan_tilt_and_cie_wheel_colors() {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut buf);
            zip.start_file("description.xml", SimpleFileOptions::default())
                .unwrap();
            zip.write_all(SAMPLE_GDTF_XML.as_bytes()).unwrap();
            zip.finish().unwrap();
        }
        let converted =
            convert_gdtf_bytes_to_ofl(&buf.into_inner()).expect("gdtf converts cleanly");
        assert_eq!(converted.manufacturer, "Robe");
        assert_eq!(converted.name, "Robe Pointe Pro");
        assert_eq!(converted.definition.categories, vec!["Moving Head"]);

        let expanded = expand_all_modes(&converted.definition).expect("expands GDTF modes");
        assert_eq!(expanded.len(), 1);
        assert_eq!(expanded[0].channel_count, 10);
        assert!(matches!(expanded[0].channels[0].role, ChannelRole::Pan));
        assert_eq!(expanded[0].channels[0].fine_channel_offset, Some(1));
        assert!(matches!(
            expanded[0].channels[4].role,
            ChannelRole::Intensity
        ));
        assert!(matches!(expanded[0].channels[6].role, ChannelRole::Zoom));
        assert!(matches!(expanded[0].channels[7].role, ChannelRole::Focus));

        match &expanded[0].channels[5].role {
            ChannelRole::WheelSlot { slots, .. } => {
                assert_eq!(slots.len(), 3);
                assert!(slots[1].colors_hex[0].starts_with("#FF"));
            }
            other => panic!("expected WheelSlot, got {other:?}"),
        }
    }

    #[test]
    fn converts_cie_xyy_primaries_to_srgb_hex() {
        let red = cie_xyy_to_srgb_hex("0.64,0.33,21.26").unwrap();
        assert_eq!(red, "#FF0000");
        let white = cie_xyy_to_srgb_hex("0.3127,0.3290,100.0").unwrap();
        assert_eq!(white, "#FFFFFF");
    }
}
