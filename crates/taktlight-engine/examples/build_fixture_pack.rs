//! Offline Fixture Database Pack Builder (`offline_fixtures.zip`).
//!
//! Usage:
//!   cargo run --release -p taktlight-engine --example build_fixture_pack -- <ofl_fixtures_dir> <qlcplus_fixtures_dir> <output_zip_path>
//!
//! Normalizes upstream Open Fixture Library (MIT / CC-BY-4.0) `.json` files and converts
//! QLC+ (Apache-2.0) `.qxf` XML files through `taktlight_engine::ofl::qxf`, validates every
//! single fixture against TaktLight's embedded offline OFL JSON Schema & mode expander,
//! deduplicates QLC+ entries that already exist in OFL, groups profiles into per-manufacturer
//! JSON buckets for ~15x DEFLATE compression, and writes `index.json` + manufacturer buckets
//! into `<output_zip_path>`.

use std::collections::{BTreeMap, HashSet};
use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};
use taktlight_engine::ofl::catalog::{CatalogIndexEntry, CatalogModeSummary, FixtureSource};
use taktlight_engine::ofl::library::{sanitize_fixture_slug, validate_and_parse_ofl};
use taktlight_engine::ofl::qxf::convert_qxf_to_ofl;
use taktlight_engine::ofl::validator::OFL_SCHEMA_BASE_URL;
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;

const VALID_CAP_TYPES: &[&str] = &[
    "NoFunction",
    "Intensity",
    "ColorIntensity",
    "ShutterStrobe",
    "WheelSlot",
    "WheelShake",
    "WheelSlotRotation",
    "WheelRotation",
    "Pan",
    "Tilt",
    "PanContinuous",
    "TiltContinuous",
    "ColorPreset",
    "ColorTemperature",
    "Zoom",
    "Focus",
    "Iris",
    "Frost",
    "Prism",
    "PrismRotation",
    "Gobo",
    "BeamAngle",
    "Effect",
    "EffectSpeed",
    "EffectDuration",
    "EffectParameter",
    "SoundSensitivity",
    "Rotation",
    "Speed",
    "Time",
    "Maintenance",
    "Generic",
];

const VALID_COLORS: &[&str] = &[
    "Red",
    "Green",
    "Blue",
    "Cyan",
    "Magenta",
    "Yellow",
    "Amber",
    "White",
    "Warm White",
    "Cold White",
    "UV",
    "Lime",
    "Indigo",
];

const VALID_SHUTTER_EFFECTS: &[&str] = &[
    "Open",
    "Closed",
    "Strobe",
    "Pulse",
    "RampUp",
    "RampDown",
    "RampUpDown",
    "Lightning",
    "Spikes",
    "Burst",
];

const VALID_SLOT_TYPES: &[&str] = &[
    "Open",
    "Closed",
    "Color",
    "Gobo",
    "Prism",
    "Frost",
    "Iris",
    "AnimationGoboStart",
    "AnimationGoboEnd",
];

fn normalize_dmx_range(val: &Value, is_16bit: bool) -> Option<[u8; 2]> {
    let arr = val.as_array()?;
    if arr.len() != 2 {
        return None;
    }
    let mut a = arr[0].as_u64()?;
    let mut b = arr[1].as_u64()?;
    if is_16bit || a > 255 || b > 255 {
        a = (a >> 8).min(255);
        b = (b >> 8).min(255);
    }
    Some([a.min(b) as u8, a.max(b) as u8])
}

fn sanitize_speed_str(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    // Keep simple valid speedValue strings; drop exotic upstream syntax that fails definitions.json
    if matches!(
        s,
        "stop" | "fast" | "slow" | "fast CW" | "slow CW" | "fast CCW" | "slow CCW"
    ) {
        return Some(s.to_string());
    }
    for unit in ["Hz", "rpm", "%", "deg/s"] {
        if let Some(prefix) = s.strip_suffix(unit) {
            let num = prefix.trim();
            if !num.is_empty() && !num.starts_with('-') && num.parse::<f64>().is_ok() {
                return Some(format!("{num}{unit}"));
            }
        }
    }
    None
}

fn sanitize_capability(cap: &Value, is_16bit: bool, with_range: bool) -> Value {
    let Some(obj) = cap.as_object() else {
        return json!({ "type": "Generic" });
    };
    let mut out = Map::new();

    if with_range {
        let range = obj
            .get("dmxRange")
            .and_then(|v| normalize_dmx_range(v, is_16bit))
            .unwrap_or([0, 255]);
        out.insert("dmxRange".to_string(), json!(range));
    }

    let raw_type = obj.get("type").and_then(Value::as_str).unwrap_or("Generic");
    let cap_type = if VALID_CAP_TYPES.contains(&raw_type) {
        raw_type
    } else if raw_type == "Fog" || raw_type == "FogOutput" || raw_type == "FogType" {
        "Intensity"
    } else if raw_type == "PanTiltSpeed" {
        "Speed"
    } else {
        "Generic"
    };

    if cap_type == "ColorIntensity" {
        let color = obj.get("color").and_then(Value::as_str).unwrap_or("");
        if VALID_COLORS.contains(&color) {
            out.insert("type".to_string(), json!("ColorIntensity"));
            out.insert("color".to_string(), json!(color));
        } else {
            out.insert("type".to_string(), json!("Generic"));
        }
    } else if cap_type == "ShutterStrobe" {
        let eff = obj
            .get("shutterEffect")
            .and_then(Value::as_str)
            .unwrap_or("Strobe");
        let valid_eff = if VALID_SHUTTER_EFFECTS.contains(&eff) {
            eff
        } else {
            "Strobe"
        };
        out.insert("type".to_string(), json!("ShutterStrobe"));
        out.insert("shutterEffect".to_string(), json!(valid_eff));
        if let Some(rt) = obj.get("randomTiming").and_then(Value::as_bool) {
            out.insert("randomTiming".to_string(), json!(rt));
        }
    } else {
        out.insert("type".to_string(), json!(cap_type));
    }

    if let Some(s) = obj
        .get("speedStart")
        .and_then(Value::as_str)
        .and_then(sanitize_speed_str)
    {
        out.insert("speedStart".to_string(), json!(s));
    }
    if let Some(s) = obj
        .get("speedEnd")
        .and_then(Value::as_str)
        .and_then(sanitize_speed_str)
    {
        out.insert("speedEnd".to_string(), json!(s));
    }
    if let Some(s) = obj.get("angleStart").and_then(Value::as_str) {
        out.insert("angleStart".to_string(), json!(s));
    }
    if let Some(s) = obj.get("angleEnd").and_then(Value::as_str) {
        out.insert("angleEnd".to_string(), json!(s));
    }
    if let Some(s) = obj.get("effectName").and_then(Value::as_str) {
        out.insert("effectName".to_string(), json!(s));
    }
    if let Some(w) = obj.get("wheel") {
        if w.is_string() || w.is_array() {
            out.insert("wheel".to_string(), w.clone());
        }
    }
    if let Some(sn) = obj.get("slotNumber").and_then(Value::as_f64) {
        if sn >= 1.0 && sn.is_finite() {
            out.insert("slotNumber".to_string(), json!(sn));
        }
    }
    if let Some(c) = obj.get("comment").and_then(Value::as_str) {
        out.insert("comment".to_string(), json!(c));
    }

    Value::Object(out)
}

fn sanitize_channel(ch: &Value) -> Value {
    let Some(obj) = ch.as_object() else {
        return json!({ "defaultValue": 0, "capability": { "type": "Generic" } });
    };
    let mut out = Map::new();
    let is_16bit = obj
        .get("dmxValueResolution")
        .and_then(Value::as_str)
        .is_some_and(|s| s == "16bit" || s == "24bit");

    if let Some(dv) = obj.get("defaultValue") {
        if let Some(n) = dv.as_u64() {
            let byte = if is_16bit || n > 255 {
                (n >> 8).min(255) as u8
            } else {
                n as u8
            };
            out.insert("defaultValue".to_string(), json!(byte));
        } else if let Some(s) = dv.as_str() {
            out.insert("defaultValue".to_string(), json!(s));
        }
    }
    if let Some(fines) = obj.get("fineChannelAliases").and_then(Value::as_array) {
        let list: Vec<Value> = fines
            .iter()
            .filter_map(|v| v.as_str().filter(|s| !s.is_empty()).map(|s| json!(s)))
            .collect();
        if !list.is_empty() {
            out.insert("fineChannelAliases".to_string(), Value::Array(list));
        }
    }
    if let Some(prec) = obj.get("precedence").and_then(Value::as_str) {
        if prec == "LTP" || prec == "HTP" {
            out.insert("precedence".to_string(), json!(prec));
        }
    }

    if let Some(cap) = obj.get("capability") {
        out.insert(
            "capability".to_string(),
            sanitize_capability(cap, is_16bit, false),
        );
    } else if let Some(caps) = obj.get("capabilities").and_then(Value::as_array) {
        let mut list: Vec<Value> = caps
            .iter()
            .map(|c| sanitize_capability(c, is_16bit, true))
            .collect();
        if list.is_empty() {
            out.insert("capability".to_string(), json!({ "type": "Generic" }));
        } else {
            // Ensure first capability isn't broken
            if list.len() == 1 {
                if let Some(first) = list.pop() {
                    let mut single = first.as_object().cloned().unwrap_or_default();
                    single.remove("dmxRange");
                    out.insert("capability".to_string(), Value::Object(single));
                }
            } else {
                out.insert("capabilities".to_string(), Value::Array(list));
            }
        }
    } else {
        out.insert("capability".to_string(), json!({ "type": "Generic" }));
    }

    Value::Object(out)
}

fn sanitize_upstream_ofl(raw: &str, manufacturer_name: &str) -> Option<String> {
    let parsed: Value = serde_json::from_str(raw).ok()?;
    let obj = parsed.as_object()?;
    let raw_name = obj.get("name")?.as_str()?.trim();
    if raw_name.is_empty() {
        return None;
    }

    let full_name = if manufacturer_name.is_empty()
        || raw_name
            .to_ascii_lowercase()
            .starts_with(&manufacturer_name.to_ascii_lowercase())
    {
        raw_name.to_string()
    } else {
        format!("{manufacturer_name} {raw_name}")
    };

    let mut root = Map::new();
    root.insert(
        "$schema".to_string(),
        json!(format!("{OFL_SCHEMA_BASE_URL}fixture.json")),
    );
    root.insert("name".to_string(), json!(full_name));
    let short = obj
        .get("shortName")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(raw_name);
    root.insert("shortName".to_string(), json!(short));

    let cats: Vec<Value> = obj
        .get("categories")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| {
                    v.as_str()
                        .filter(|s| !s.trim().is_empty())
                        .map(|s| json!(s))
                })
                .collect()
        })
        .unwrap_or_default();
    root.insert(
        "categories".to_string(),
        if cats.is_empty() {
            json!(["Other"])
        } else {
            Value::Array(cats)
        },
    );

    let meta_obj = obj.get("meta").and_then(Value::as_object);
    let authors: Vec<Value> = meta_obj
        .and_then(|m| m.get("authors"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| {
                    v.as_str()
                        .filter(|s| !s.trim().is_empty())
                        .map(|s| json!(s))
                })
                .collect()
        })
        .filter(|v: &Vec<Value>| !v.is_empty())
        .unwrap_or_else(|| vec![json!("Open Fixture Library")]);
    let create_date = meta_obj
        .and_then(|m| m.get("createDate"))
        .and_then(Value::as_str)
        .filter(|s| s.len() == 10)
        .unwrap_or("2025-01-01");
    let modify_date = meta_obj
        .and_then(|m| m.get("lastModifyDate"))
        .and_then(Value::as_str)
        .filter(|s| s.len() == 10)
        .unwrap_or(create_date);
    root.insert(
        "meta".to_string(),
        json!({
            "authors": authors,
            "createDate": create_date,
            "lastModifyDate": modify_date
        }),
    );

    if let Some(matrix) = obj.get("matrix") {
        root.insert("matrix".to_string(), matrix.clone());
    }

    if let Some(wheels) = obj.get("wheels").and_then(Value::as_object) {
        let mut clean_wheels = Map::new();
        for (wname, wval) in wheels {
            if let Some(slots) = wval.get("slots").and_then(Value::as_array) {
                let clean_slots: Vec<Value> = slots
                    .iter()
                    .map(|s| {
                        let so = s.as_object();
                        let raw_st = so
                            .and_then(|o| o.get("type"))
                            .and_then(Value::as_str)
                            .unwrap_or("Color");
                        let st = if VALID_SLOT_TYPES.contains(&raw_st) {
                            raw_st
                        } else if raw_st == "Split" {
                            "Color"
                        } else {
                            "Open"
                        };
                        let mut m = Map::new();
                        m.insert("type".to_string(), json!(st));
                        if let Some(nm) = so
                            .and_then(|o| o.get("name"))
                            .and_then(Value::as_str)
                            .filter(|x| !x.trim().is_empty())
                        {
                            m.insert("name".to_string(), json!(nm));
                        }
                        if let Some(cols) =
                            so.and_then(|o| o.get("colors")).and_then(Value::as_array)
                        {
                            let valid_cols: Vec<Value> = cols
                                .iter()
                                .filter_map(|c| {
                                    let cs = c.as_str()?;
                                    if cs.len() == 7
                                        && cs.starts_with('#')
                                        && cs[1..].chars().all(|ch| ch.is_ascii_hexdigit())
                                    {
                                        Some(json!(cs.to_ascii_uppercase()))
                                    } else {
                                        None
                                    }
                                })
                                .collect();
                            if !valid_cols.is_empty() {
                                m.insert("colors".to_string(), Value::Array(valid_cols));
                            }
                        }
                        Value::Object(m)
                    })
                    .collect();
                if !clean_slots.is_empty() {
                    let mut wobj = Map::new();
                    if let Some(dir) = wval.get("direction").and_then(Value::as_str) {
                        if dir == "CW" || dir == "CCW" {
                            wobj.insert("direction".to_string(), json!(dir));
                        }
                    }
                    wobj.insert("slots".to_string(), Value::Array(clean_slots));
                    clean_wheels.insert(wname.clone(), Value::Object(wobj));
                }
            }
        }
        if !clean_wheels.is_empty() {
            root.insert("wheels".to_string(), Value::Object(clean_wheels));
        }
    }

    let mut clean_avail = Map::new();
    let mut switching_aliases: HashSet<String> = HashSet::new();
    if let Some(avail) = obj.get("availableChannels").and_then(Value::as_object) {
        for (k, v) in avail {
            if let Some(caps) = v.get("capabilities").and_then(Value::as_array) {
                for c in caps {
                    if let Some(sw) = c.get("switchChannels").and_then(Value::as_object) {
                        for alias in sw.keys() {
                            switching_aliases.insert(alias.clone());
                        }
                    }
                }
            }
            clean_avail.insert(k.clone(), sanitize_channel(v));
        }
    }
    for alias in &switching_aliases {
        if !clean_avail.contains_key(alias) {
            clean_avail.insert(
                alias.clone(),
                json!({ "defaultValue": 0, "capability": { "type": "Generic" } }),
            );
        }
    }
    if !clean_avail.is_empty() {
        root.insert("availableChannels".to_string(), Value::Object(clean_avail));
    }

    if let Some(tmpl) = obj.get("templateChannels").and_then(Value::as_object) {
        let mut clean_tmpl = Map::new();
        for (k, v) in tmpl {
            clean_tmpl.insert(k.clone(), sanitize_channel(v));
        }
        if !clean_tmpl.is_empty() {
            root.insert("templateChannels".to_string(), Value::Object(clean_tmpl));
        }
    }

    let modes = obj.get("modes")?.as_array()?;
    let mut clean_modes = Vec::new();
    for m in modes {
        let Some(mo) = m.as_object() else { continue };
        let Some(mname) = mo
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
        else {
            continue;
        };
        let Some(mchs) = mo.get("channels").and_then(Value::as_array) else {
            continue;
        };
        if mchs.is_empty() {
            continue;
        }
        let mut mobj = Map::new();
        mobj.insert("name".to_string(), json!(mname));
        if let Some(sn) = mo
            .get("shortName")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
        {
            mobj.insert("shortName".to_string(), json!(sn));
        }
        mobj.insert("channels".to_string(), Value::Array(mchs.clone()));
        clean_modes.push(Value::Object(mobj));
    }
    if clean_modes.is_empty() {
        return None;
    }
    root.insert("modes".to_string(), Value::Array(clean_modes));

    serde_json::to_string(&Value::Object(root)).ok()
}

fn collect_files(dir: &Path, ext: &str, out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            collect_files(&p, ext, out);
        } else if p
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case(ext))
        {
            out.push(p);
        }
    }
}

fn dedup_key(manufacturer: &str, name: &str) -> String {
    let norm = |s: &str| -> String {
        s.chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .map(|c| c.to_ascii_lowercase())
            .collect()
    };
    let m = norm(manufacturer);
    let n = norm(name);
    if n.starts_with(&m) {
        n
    } else {
        format!("{m}{n}")
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 4 {
        eprintln!(
            "Usage: build_fixture_pack <ofl_fixtures_dir> <qlcplus_fixtures_dir> <output_zip>"
        );
        std::process::exit(1);
    }
    let ofl_dir = PathBuf::from(&args[1]);
    let qlc_dir = PathBuf::from(&args[2]);
    let output_zip = PathBuf::from(&args[3]);

    // Load OFL manufacturers.json map (slug -> display name)
    let mut ofl_mfrs: BTreeMap<String, String> = BTreeMap::new();
    if let Ok(raw) = fs::read_to_string(ofl_dir.join("manufacturers.json")) {
        if let Ok(val) = serde_json::from_str::<Value>(&raw) {
            if let Some(obj) = val.as_object() {
                for (k, v) in obj {
                    if k.starts_with('$') {
                        continue;
                    }
                    if let Some(name) = v.get("name").and_then(Value::as_str) {
                        ofl_mfrs.insert(k.clone(), name.to_string());
                    }
                }
            }
        }
    }

    let mut index: Vec<CatalogIndexEntry> = Vec::new();
    let mut buckets: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
    let mut seen_dedup: HashSet<String> = HashSet::new();
    let mut seen_ids: HashSet<String> = HashSet::new();

    // 1. Ingest Open Fixture Library (.json)
    let mut ofl_files = Vec::new();
    collect_files(&ofl_dir, "json", &mut ofl_files);
    ofl_files.sort();

    let mut ofl_ok = 0usize;
    let mut ofl_skip = 0usize;

    for path in ofl_files {
        let Some(parent) = path.parent() else {
            continue;
        };
        if parent == ofl_dir {
            continue; // skip manufacturers.json / top-level files
        }
        let Some(mfr_slug) = parent.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(file_stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Ok(raw) = fs::read_to_string(&path) else {
            ofl_skip += 1;
            continue;
        };
        // Skip redirect files
        if raw.contains("\"redirectTo\"") {
            continue;
        }
        let mfr_name = ofl_mfrs
            .get(mfr_slug)
            .cloned()
            .unwrap_or_else(|| mfr_slug.replace('-', " "));
        let Some(sanitized) = sanitize_upstream_ofl(&raw, &mfr_name) else {
            ofl_skip += 1;
            continue;
        };
        let Ok((def, expanded)) = validate_and_parse_ofl(&sanitized) else {
            ofl_skip += 1;
            continue;
        };
        if expanded.is_empty() {
            ofl_skip += 1;
            continue;
        }

        let mfr_key = sanitize_fixture_slug(mfr_slug).unwrap_or_else(|| "generic".to_string());
        let entry_key = sanitize_fixture_slug(file_stem).unwrap_or_else(|| "fixture".to_string());
        let id = format!("ofl/{mfr_key}/{entry_key}");
        if !seen_ids.insert(id.clone()) {
            continue;
        }
        seen_dedup.insert(dedup_key(&mfr_name, &def.name));

        let min_ch = expanded.iter().map(|m| m.channel_count).min().unwrap_or(1);
        let max_ch = expanded.iter().map(|m| m.channel_count).max().unwrap_or(1);
        let pixel_count = expanded
            .iter()
            .map(|m| m.cells.len() as u16)
            .max()
            .unwrap_or(1);
        let modes: Vec<CatalogModeSummary> = expanded
            .iter()
            .map(|m| CatalogModeSummary {
                name: m.name.clone(),
                short_name: m.short_name.clone(),
                channel_count: m.channel_count,
                cell_count: m.cells.len(),
            })
            .collect();

        let bucket = format!("ofl/{mfr_key}.json");
        buckets
            .entry(bucket.clone())
            .or_default()
            .insert(entry_key.clone(), sanitized);

        index.push(CatalogIndexEntry {
            id,
            source: FixtureSource::Ofl,
            manufacturer: mfr_name,
            manufacturer_key: mfr_key,
            name: def.name.clone(),
            short_name: def.short_name.unwrap_or_else(|| def.name.clone()),
            categories: def.categories,
            pixel_count,
            min_channels: min_ch,
            max_channels: max_ch,
            modes,
            bucket,
            entry_key,
        });
        ofl_ok += 1;
    }

    // 2. Ingest QLC+ (.qxf -> OFL)
    let mut qlc_files = Vec::new();
    collect_files(&qlc_dir, "qxf", &mut qlc_files);
    qlc_files.sort();

    let mut qlc_ok = 0usize;
    let mut qlc_dedup = 0usize;
    let mut qlc_skip = 0usize;

    for path in qlc_files {
        let Ok(xml) = fs::read_to_string(&path) else {
            qlc_skip += 1;
            continue;
        };
        let Ok(converted) = convert_qxf_to_ofl(&xml) else {
            qlc_skip += 1;
            continue;
        };
        let dk = dedup_key(&converted.manufacturer, &converted.definition.name);
        if seen_dedup.contains(&dk) {
            qlc_dedup += 1;
            continue;
        }
        // Minify JSON for compact packing
        let minified = serde_json::from_str::<Value>(&converted.raw_json)
            .and_then(|v| serde_json::to_string(&v))
            .unwrap_or(converted.raw_json.clone());
        let Ok((def, expanded)) = validate_and_parse_ofl(&minified) else {
            qlc_skip += 1;
            continue;
        };
        if expanded.is_empty() {
            qlc_skip += 1;
            continue;
        }

        let mfr_name = if converted.manufacturer.trim().is_empty() {
            "Generic".to_string()
        } else {
            converted.manufacturer.trim().to_string()
        };
        let mfr_key = sanitize_fixture_slug(&mfr_name).unwrap_or_else(|| "generic".to_string());
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&converted.model);
        let entry_key = sanitize_fixture_slug(stem).unwrap_or_else(|| "fixture".to_string());
        let id = format!("qlcplus/{mfr_key}/{entry_key}");
        if !seen_ids.insert(id.clone()) {
            continue;
        }
        seen_dedup.insert(dk);

        let min_ch = expanded.iter().map(|m| m.channel_count).min().unwrap_or(1);
        let max_ch = expanded.iter().map(|m| m.channel_count).max().unwrap_or(1);
        let pixel_count = expanded
            .iter()
            .map(|m| m.cells.len() as u16)
            .max()
            .unwrap_or(1);
        let modes: Vec<CatalogModeSummary> = expanded
            .iter()
            .map(|m| CatalogModeSummary {
                name: m.name.clone(),
                short_name: m.short_name.clone(),
                channel_count: m.channel_count,
                cell_count: m.cells.len(),
            })
            .collect();

        let bucket = format!("qlcplus/{mfr_key}.json");
        buckets
            .entry(bucket.clone())
            .or_default()
            .insert(entry_key.clone(), minified);

        index.push(CatalogIndexEntry {
            id,
            source: FixtureSource::QlcPlus,
            manufacturer: mfr_name,
            manufacturer_key: mfr_key,
            name: def.name.clone(),
            short_name: def.short_name.unwrap_or_else(|| def.name.clone()),
            categories: def.categories,
            pixel_count,
            min_channels: min_ch,
            max_channels: max_ch,
            modes,
            bucket,
            entry_key,
        });
        qlc_ok += 1;
    }

    index.sort_by(|a, b| {
        a.manufacturer
            .to_ascii_lowercase()
            .cmp(&b.manufacturer.to_ascii_lowercase())
            .then_with(|| {
                a.name
                    .to_ascii_lowercase()
                    .cmp(&b.name.to_ascii_lowercase())
            })
    });

    if let Some(parent) = output_zip.parent() {
        fs::create_dir_all(parent).expect("create assets dir");
    }
    let file = fs::File::create(&output_zip).expect("create output zip");
    let mut zip = zip::ZipWriter::new(file);
    let opts = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .compression_level(Some(9));

    let index_json = serde_json::to_string(&index).expect("serialize index");
    zip.start_file("index.json", opts)
        .expect("start index.json");
    zip.write_all(index_json.as_bytes())
        .expect("write index.json");

    for (bucket_path, entries) in &buckets {
        let bucket_json = serde_json::to_string(entries).expect("serialize bucket");
        zip.start_file(bucket_path, opts).expect("start bucket");
        zip.write_all(bucket_json.as_bytes()).expect("write bucket");
    }
    zip.finish().expect("finish zip");

    let zip_size = fs::metadata(&output_zip).map(|m| m.len()).unwrap_or(0);
    println!(
        "Built {} ({:.2} MiB): OFL={} (skipped={}), QLC+={} (dedup={}, skipped={}), total={}, buckets={}",
        output_zip.display(),
        zip_size as f64 / (1024.0 * 1024.0),
        ofl_ok,
        ofl_skip,
        qlc_ok,
        qlc_dedup,
        qlc_skip,
        index.len(),
        buckets.len()
    );
}
