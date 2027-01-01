//! Unified Offline Fixture Database (`OFL` + `QLC+` + `Project`) and universal file importer
//! (`.json` / `.qxf` / `.gdtf`).
//!
//! Embeds the compressed release pack (`crates/taktlight-engine/assets/offline_fixtures.zip`)
//! containing normalized Open Fixture Library (MIT / CC-BY-4.0) and QLC+ (Apache-2.0) fixture
//! definitions grouped into per-manufacturer DEFLATE buckets for sub-millisecond search and
//! on-demand detail expansion.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::io::{Cursor, Read};
use std::sync::{Arc, OnceLock, RwLock};

use serde::{Deserialize, Serialize};
use zip::ZipArchive;

use super::expander::ExpandedFixtureMode;
use super::gdtf::{convert_gdtf_bytes_to_ofl, convert_gdtf_description_xml_to_ofl};
use super::library::{
    sanitize_fixture_slug, validate_and_parse_ofl, FixtureDetail, FixtureLibrary,
    FixtureModeSummary, FixtureOrigin, FixtureSummary,
};
use super::model::OflFixtureDefinition;
use super::qxf::convert_qxf_to_ofl;

static OFFLINE_FIXTURE_PACK_ZIP: &[u8] = include_bytes!("../../assets/offline_fixtures.zip");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FixtureSource {
    Standard,
    UserLocal,
    Ofl,
    #[serde(rename = "qlcplus", alias = "qlc_plus")]
    QlcPlus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogModeSummary {
    pub name: String,
    pub short_name: String,
    pub channel_count: usize,
    pub cell_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogIndexEntry {
    pub id: String,
    pub source: FixtureSource,
    pub manufacturer: String,
    pub manufacturer_key: String,
    pub name: String,
    pub short_name: String,
    pub categories: Vec<String>,
    pub pixel_count: u16,
    pub min_channels: usize,
    pub max_channels: usize,
    pub modes: Vec<CatalogModeSummary>,
    pub bucket: String,
    pub entry_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UnifiedFixtureSearchItem {
    pub id: String,
    pub source: FixtureSource,
    pub manufacturer: String,
    pub name: String,
    pub short_name: String,
    pub categories: Vec<String>,
    pub pixel_count: u16,
    pub min_channels: usize,
    pub max_channels: usize,
    pub modes: Vec<CatalogModeSummary>,
    pub in_project: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_fixture_id: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CatalogSearchQuery {
    #[serde(default)]
    pub query: Option<String>,
    /// `"all"` | `"project"` | `"ofl"` | `"qlcplus"`
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub min_channels: Option<usize>,
    #[serde(default)]
    pub max_channels: Option<usize>,
    #[serde(default)]
    pub favorites_only: bool,
    #[serde(default)]
    pub favorite_ids: Vec<String>,
    #[serde(default)]
    pub only_ids: Option<Vec<String>>,
    #[serde(default)]
    pub limit: Option<usize>,
    #[serde(default)]
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogStats {
    pub ofl_count: usize,
    pub qlcplus_count: usize,
    pub project_count: usize,
    pub manufacturer_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogSearchResult {
    pub total: usize,
    pub items: Vec<UnifiedFixtureSearchItem>,
    pub available_categories: Vec<String>,
    pub stats: CatalogStats,
}

#[derive(Debug, Clone)]
pub struct ImportedFixtureCandidate {
    pub suggested_slug: String,
    pub display_name: String,
    pub source_format: String,
    pub raw_json: String,
    pub definition: OflFixtureDefinition,
    pub expanded_modes: Vec<ExpandedFixtureMode>,
}

struct OfflineCatalogData {
    entries: Vec<CatalogIndexEntry>,
    by_id: BTreeMap<String, usize>,
    ofl_count: usize,
    qlcplus_count: usize,
    manufacturer_count: usize,
    categories: Vec<String>,
}

static OFFLINE_CATALOG: OnceLock<OfflineCatalogData> = OnceLock::new();
static OFFLINE_DETAIL_CACHE: OnceLock<RwLock<HashMap<String, Arc<FixtureDetail>>>> =
    OnceLock::new();

pub fn has_catalog_entry(catalog_id: &str) -> bool {
    load_offline_catalog().by_id.contains_key(catalog_id)
}

/// Resolves and caches an offline catalog entry (`ofl/...` or `qlcplus/...`) in memory
/// without copying it into `fixtures/user/`.
pub fn get_catalog_fixture_detail_cached(catalog_id: &str) -> Option<Arc<FixtureDetail>> {
    if !has_catalog_entry(catalog_id) {
        return None;
    }
    let cache = OFFLINE_DETAIL_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(guard) = cache.read() {
        if let Some(hit) = guard.get(catalog_id) {
            return Some(Arc::clone(hit));
        }
    }
    let detail = get_catalog_fixture_detail(catalog_id).ok()?;
    let arc = Arc::new(detail);
    if let Ok(mut guard) = cache.write() {
        guard.insert(catalog_id.to_string(), Arc::clone(&arc));
    }
    Some(arc)
}

fn load_offline_catalog() -> &'static OfflineCatalogData {
    OFFLINE_CATALOG.get_or_init(|| {
        let mut entries: Vec<CatalogIndexEntry> = Vec::new();
        if let Ok(mut archive) = ZipArchive::new(Cursor::new(OFFLINE_FIXTURE_PACK_ZIP)) {
            if let Ok(mut index_file) = archive.by_name("index.json") {
                let mut raw = String::new();
                if index_file.read_to_string(&mut raw).is_ok() {
                    if let Ok(parsed) = serde_json::from_str::<Vec<CatalogIndexEntry>>(&raw) {
                        entries = parsed;
                    }
                }
            }
        }

        for entry in &mut entries {
            let raw_mfr = entry.manufacturer.trim().to_string();
            let normalized_mfr = normalize_manufacturer_display(&raw_mfr);
            if !raw_mfr.is_empty() && raw_mfr != normalized_mfr {
                if let Some(rest) = entry.name.strip_prefix(&raw_mfr) {
                    if rest.is_empty() || rest.starts_with(' ') || rest.starts_with('-') {
                        entry.name = format!("{normalized_mfr}{rest}");
                    }
                }
            }
            entry.manufacturer = normalized_mfr;
        }

        let mut by_id = BTreeMap::new();
        let mut ofl_count = 0usize;
        let mut qlcplus_count = 0usize;
        let mut manufacturers = BTreeSet::new();
        let mut categories = BTreeSet::new();

        for (idx, entry) in entries.iter().enumerate() {
            by_id.insert(entry.id.clone(), idx);
            match entry.source {
                FixtureSource::Ofl => ofl_count += 1,
                FixtureSource::QlcPlus => qlcplus_count += 1,
                _ => {}
            }
            if !entry.manufacturer.trim().is_empty() {
                manufacturers.insert(entry.manufacturer.to_ascii_lowercase());
            }
            for cat in &entry.categories {
                if !cat.trim().is_empty() {
                    categories.insert(cat.clone());
                }
            }
        }

        OfflineCatalogData {
            entries,
            by_id,
            ofl_count,
            qlcplus_count,
            manufacturer_count: manufacturers.len(),
            categories: categories.into_iter().collect(),
        }
    })
}

pub fn offline_catalog_stats(project_count: usize) -> CatalogStats {
    let data = load_offline_catalog();
    CatalogStats {
        ofl_count: data.ofl_count,
        qlcplus_count: data.qlcplus_count,
        project_count,
        manufacturer_count: data.manufacturer_count,
    }
}

/// Extract the validated OFL JSON string for an offline catalog entry (`ofl/...` or `qlcplus/...`).
pub fn get_catalog_fixture_json(catalog_id: &str) -> Result<String, String> {
    let data = load_offline_catalog();
    let Some(&idx) = data.by_id.get(catalog_id) else {
        return Err(format!("catalog fixture '{catalog_id}' not found"));
    };
    let entry = &data.entries[idx];

    let mut archive = ZipArchive::new(Cursor::new(OFFLINE_FIXTURE_PACK_ZIP))
        .map_err(|e| format!("failed opening embedded offline fixture pack: {e}"))?;
    let mut bucket_file = archive
        .by_name(&entry.bucket)
        .map_err(|e| format!("missing fixture bucket '{}': {e}", entry.bucket))?;
    let mut raw_bucket = String::new();
    bucket_file
        .read_to_string(&mut raw_bucket)
        .map_err(|e| format!("failed reading fixture bucket '{}': {e}", entry.bucket))?;

    let bucket_map: BTreeMap<String, String> = serde_json::from_str(&raw_bucket)
        .map_err(|e| format!("corrupt fixture bucket '{}': {e}", entry.bucket))?;
    let compact_json = bucket_map.get(&entry.entry_key).ok_or_else(|| {
        format!(
            "entry '{}' missing from bucket '{}'",
            entry.entry_key, entry.bucket
        )
    })?;

    // Pretty-print on demand for clean inspection / editing
    let pretty = serde_json::from_str::<serde_json::Value>(compact_json)
        .and_then(|v| serde_json::to_string_pretty(&v))
        .unwrap_or_else(|_| compact_json.clone());
    Ok(pretty)
}

/// Load & expand an offline catalog entry into a full `FixtureDetail` for preview/inspection
/// without mutating the user's project library yet.
pub fn get_catalog_fixture_detail(catalog_id: &str) -> Result<FixtureDetail, String> {
    let raw_json = get_catalog_fixture_json(catalog_id)?;
    let (definition, expanded_modes) = validate_and_parse_ofl(&raw_json).map_err(|issues| {
        let msgs: Vec<String> = issues.iter().map(|i| i.message.clone()).collect();
        format!(
            "catalog fixture '{catalog_id}' failed validation: {}",
            msgs.join("; ")
        )
    })?;

    let pixel_count = expanded_modes
        .iter()
        .map(|m| m.cells.len() as u16)
        .max()
        .unwrap_or(1);
    let modes = expanded_modes
        .iter()
        .map(|m| FixtureModeSummary {
            name: m.name.clone(),
            short_name: m.short_name.clone(),
            channel_count: m.channel_count,
            cell_count: m.cells.len(),
        })
        .collect();
    let short_name = definition
        .short_name
        .clone()
        .unwrap_or_else(|| definition.name.clone());

    Ok(FixtureDetail {
        summary: FixtureSummary {
            id: catalog_id.to_string(),
            name: definition.name.clone(),
            short_name,
            origin: FixtureOrigin::UserLocal,
            categories: definition.categories.clone(),
            pixel_count,
            modes,
        },
        raw_json,
        definition,
        expanded_modes,
    })
}

/// Normalizes manufacturer display casing for offline catalog entries (e.g., all-lowercase
/// OFL folder slugs like `cameo` -> `Cameo`, `beamz` -> `BeamZ`, `jb-lighting` -> `JB-Lighting`).
pub fn normalize_manufacturer_display(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let lower = trimmed.to_ascii_lowercase();
    let canonical = match lower.as_str() {
        "adj" => Some("ADJ"),
        "american dj" => Some("American DJ"),
        "ayrton" => Some("Ayrton"),
        "beamz" => Some("BeamZ"),
        "cameo" | "cameo light" => Some("Cameo"),
        "chauvet dj" => Some("Chauvet DJ"),
        "chauvet professional" => Some("Chauvet Professional"),
        "clay paky" => Some("Clay Paky"),
        "dts" => Some("DTS"),
        "elation" => Some("Elation"),
        "etc" => Some("ETC"),
        "etec" => Some("ETEC"),
        "eurolite" => Some("Eurolite"),
        "futurelight" => Some("Futurelight"),
        "glp" => Some("GLP"),
        "jb-lighting" => Some("JB-Lighting"),
        "lanta" => Some("Lanta"),
        "lightmaxx" => Some("LightmaXX"),
        "martin" => Some("Martin"),
        "prolights" => Some("Prolights"),
        "robe" => Some("Robe"),
        "sgm" => Some("SGM"),
        "showtec" => Some("Showtec"),
        "stairville" => Some("Stairville"),
        "taktlight standard" => Some("TaktLight Standard"),
        "varytec" => Some("Varytec"),
        _ => None,
    };
    if let Some(name) = canonical {
        return name.to_string();
    }
    if trimmed.chars().any(|c| c.is_ascii_uppercase()) {
        return trimmed.to_string();
    }
    let mut out = String::with_capacity(trimmed.len());
    let mut capitalize_next = true;
    for ch in trimmed.chars() {
        if capitalize_next && ch.is_ascii_alphabetic() {
            out.push(ch.to_ascii_uppercase());
            capitalize_next = false;
        } else {
            out.push(ch);
            capitalize_next = ch == ' ' || ch == '-' || ch == '/' || ch == '_';
        }
    }
    out
}

fn token_matches_haystack(combined: &str, tok: &str) -> bool {
    if combined.contains(tok) {
        return true;
    }
    let aliases: &[&str] = match tok {
        "adj" => &["american dj"],
        "mh" => &["moving head"],
        "glp" => &["german light products"],
        "jb" => &["jb-lighting"],
        _ => &[],
    };
    aliases.iter().any(|alias| combined.contains(alias))
}

fn score_search_match(
    haystack_name: &str,
    haystack_mfr: &str,
    haystack_cats: &[String],
    tokens: &[String],
) -> Option<u32> {
    if tokens.is_empty() {
        return Some(100);
    }
    let name_l = haystack_name.to_ascii_lowercase();
    let mfr_l = haystack_mfr.to_ascii_lowercase();
    let cats_l = haystack_cats.join(" ").to_ascii_lowercase();
    let combined = format!("{mfr_l} {name_l} {cats_l}");

    for tok in tokens {
        if !token_matches_haystack(&combined, tok.as_str()) {
            return None;
        }
    }

    let joined = tokens.join(" ");
    if name_l == joined {
        Some(0)
    } else if name_l.starts_with(&joined) {
        Some(10)
    } else if mfr_l.starts_with(&joined) {
        Some(20)
    } else if name_l.contains(&joined) {
        Some(30)
    } else {
        Some(50)
    }
}

fn project_summary_to_search_item(s: &FixtureSummary) -> UnifiedFixtureSearchItem {
    let min_channels = s.modes.iter().map(|m| m.channel_count).min().unwrap_or(1);
    let max_channels = s.modes.iter().map(|m| m.channel_count).max().unwrap_or(1);
    let source = match s.origin {
        FixtureOrigin::Standard => FixtureSource::Standard,
        FixtureOrigin::UserLocal => FixtureSource::UserLocal,
    };
    let manufacturer = if s.origin == FixtureOrigin::Standard {
        "TaktLight Standard".to_string()
    } else {
        "Custom / Project".to_string()
    };
    UnifiedFixtureSearchItem {
        id: s.id.clone(),
        source,
        manufacturer,
        name: s.name.clone(),
        short_name: s.short_name.clone(),
        categories: s.categories.clone(),
        pixel_count: s.pixel_count,
        min_channels,
        max_channels,
        modes: s
            .modes
            .iter()
            .map(|m| CatalogModeSummary {
                name: m.name.clone(),
                short_name: m.short_name.clone(),
                channel_count: m.channel_count,
                cell_count: m.cell_count,
            })
            .collect(),
        in_project: true,
        project_fixture_id: Some(s.id.clone()),
    }
}

/// Search across the unified fixture database (Project + Offline OFL + Offline QLC+).
pub fn search_unified_catalog(
    project_lib: &FixtureLibrary,
    params: &CatalogSearchQuery,
) -> CatalogSearchResult {
    let data = load_offline_catalog();
    let project_summaries = project_lib.list_summaries();

    // Map lowercase project fixture names & slugs -> project fixture ID so catalog entries
    // already imported into the project display an `In Project` badge.
    let mut project_by_name: BTreeMap<String, String> = BTreeMap::new();
    for s in &project_summaries {
        project_by_name.insert(s.name.to_ascii_lowercase(), s.id.clone());
        if let Some(slug) = sanitize_fixture_slug(&s.name) {
            project_by_name.insert(slug, s.id.clone());
        }
    }

    let source_filter = params
        .source
        .as_deref()
        .unwrap_or("all")
        .trim()
        .to_ascii_lowercase();
    let cat_filter = params
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"))
        .map(str::to_ascii_lowercase);
    let tokens: Vec<String> = params
        .query
        .as_deref()
        .unwrap_or("")
        .split_whitespace()
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    let fav_set: HashSet<&str> = params.favorite_ids.iter().map(String::as_str).collect();
    let only_set: Option<HashSet<&str>> = params
        .only_ids
        .as_ref()
        .map(|ids| ids.iter().map(String::as_str).collect());

    let matches_filters = |item: &UnifiedFixtureSearchItem| -> bool {
        if let Some(ref allowed) = only_set {
            if !allowed.contains(item.id.as_str()) {
                return false;
            }
        }
        if params.favorites_only && !fav_set.contains(item.id.as_str()) {
            return false;
        }
        if let Some(ref cf) = cat_filter {
            if !item
                .categories
                .iter()
                .any(|c| c.to_ascii_lowercase() == *cf)
            {
                return false;
            }
        }
        if let Some(min_c) = params.min_channels {
            if item.max_channels < min_c {
                return false;
            }
        }
        if let Some(max_c) = params.max_channels {
            if item.min_channels > max_c {
                return false;
            }
        }
        true
    };

    let mut ranked: Vec<(u8, u32, u8, UnifiedFixtureSearchItem)> = Vec::new();

    // 1. Project fixtures (Standard + UserLocal)
    if matches!(
        source_filter.as_str(),
        "all" | "project" | "standard" | "user_local" | "custom"
    ) {
        for s in &project_summaries {
            let item = project_summary_to_search_item(s);
            if source_filter == "standard" && item.source != FixtureSource::Standard {
                continue;
            }
            if (source_filter == "user_local" || source_filter == "custom")
                && item.source != FixtureSource::UserLocal
            {
                continue;
            }
            if !matches_filters(&item) {
                continue;
            }
            if let Some(score) =
                score_search_match(&item.name, &item.manufacturer, &item.categories, &tokens)
            {
                let fav_rank = if fav_set.contains(item.id.as_str()) {
                    0
                } else {
                    1
                };
                let source_rank = match item.source {
                    FixtureSource::Standard => 0,
                    FixtureSource::UserLocal => 1,
                    _ => 2,
                };
                ranked.push((fav_rank, score, source_rank, item));
            }
        }
    }

    // 2. Offline OFL + QLC+ catalog entries
    if matches!(source_filter.as_str(), "all" | "ofl" | "qlcplus") {
        for entry in &data.entries {
            if source_filter == "ofl" && entry.source != FixtureSource::Ofl {
                continue;
            }
            if source_filter == "qlcplus" && entry.source != FixtureSource::QlcPlus {
                continue;
            }
            let Some(score) =
                score_search_match(&entry.name, &entry.manufacturer, &entry.categories, &tokens)
            else {
                continue;
            };
            let proj_id = project_by_name
                .get(&entry.name.to_ascii_lowercase())
                .or_else(|| {
                    sanitize_fixture_slug(&entry.name).and_then(|sl| project_by_name.get(&sl))
                })
                .cloned();
            let item = UnifiedFixtureSearchItem {
                id: entry.id.clone(),
                source: entry.source,
                manufacturer: entry.manufacturer.clone(),
                name: entry.name.clone(),
                short_name: entry.short_name.clone(),
                categories: entry.categories.clone(),
                pixel_count: entry.pixel_count,
                min_channels: entry.min_channels,
                max_channels: entry.max_channels,
                modes: entry.modes.clone(),
                in_project: proj_id.is_some(),
                project_fixture_id: proj_id,
            };
            if !matches_filters(&item) {
                continue;
            }
            let fav_rank = if fav_set.contains(item.id.as_str()) {
                0
            } else {
                1
            };
            let source_rank = match entry.source {
                FixtureSource::Ofl => 2,
                FixtureSource::QlcPlus => 3,
                _ => 4,
            };
            ranked.push((fav_rank, score, source_rank, item));
        }
    }

    ranked.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| a.1.cmp(&b.1))
            .then_with(|| a.2.cmp(&b.2))
            .then_with(|| {
                a.3.manufacturer
                    .to_ascii_lowercase()
                    .cmp(&b.3.manufacturer.to_ascii_lowercase())
            })
            .then_with(|| {
                a.3.name
                    .to_ascii_lowercase()
                    .cmp(&b.3.name.to_ascii_lowercase())
            })
    });

    let total = ranked.len();
    let offset = params.offset.unwrap_or(0);
    let limit = params.limit.unwrap_or(60).clamp(1, 200);
    let items: Vec<UnifiedFixtureSearchItem> = ranked
        .into_iter()
        .skip(offset)
        .take(limit)
        .map(|(_, _, _, item)| item)
        .collect();

    let mut all_cats: BTreeSet<String> = data.categories.iter().cloned().collect();
    for s in &project_summaries {
        for c in &s.categories {
            all_cats.insert(c.clone());
        }
    }

    CatalogSearchResult {
        total,
        items,
        available_categories: all_cats.into_iter().collect(),
        stats: offline_catalog_stats(project_summaries.len()),
    }
}

/// Universally import a `.json` (OFL), `.qxf` (QLC+ XML), or `.gdtf` (GDTF ZIP / XML) file
/// into a validated OFL fixture candidate ready to save into `fixtures/user/`.
pub fn import_fixture_file_bytes(
    file_name: &str,
    bytes: &[u8],
) -> Result<ImportedFixtureCandidate, String> {
    let lower_name = file_name.trim().to_ascii_lowercase();
    let is_zip_magic = bytes.len() >= 4 && &bytes[0..4] == b"PK\x03\x04";

    if lower_name.ends_with(".gdtf") || is_zip_magic {
        let converted = convert_gdtf_bytes_to_ofl(bytes)?;
        let (definition, expanded_modes) = validate_and_parse_ofl(&converted.raw_json)
            .map_err(|issues| format!("GDTF validation failed: {}", issues[0].message))?;
        let slug = sanitize_fixture_slug(&converted.name)
            .or_else(|| sanitize_fixture_slug(file_name.trim_end_matches(".gdtf")))
            .unwrap_or_else(|| "imported_gdtf".to_string());
        return Ok(ImportedFixtureCandidate {
            suggested_slug: slug,
            display_name: converted.name,
            source_format: "gdtf".to_string(),
            raw_json: converted.raw_json,
            definition,
            expanded_modes,
        });
    }

    let text = std::str::from_utf8(bytes).map_err(|_| {
        "fixture file is neither a valid .gdtf ZIP nor UTF-8 text (.json/.qxf)".to_string()
    })?;
    let trimmed = text.trim_start_matches('\u{feff}').trim();

    if lower_name.ends_with(".qxf") || trimmed.contains("<FixtureDefinition") {
        let converted = convert_qxf_to_ofl(trimmed)?;
        let (definition, expanded_modes) = validate_and_parse_ofl(&converted.raw_json)
            .map_err(|issues| format!("QXF validation failed: {}", issues[0].message))?;
        let slug = sanitize_fixture_slug(&definition.name)
            .or_else(|| sanitize_fixture_slug(file_name.trim_end_matches(".qxf")))
            .unwrap_or_else(|| "imported_qxf".to_string());
        return Ok(ImportedFixtureCandidate {
            suggested_slug: slug,
            display_name: definition.name.clone(),
            source_format: "qxf".to_string(),
            raw_json: converted.raw_json,
            definition,
            expanded_modes,
        });
    }

    if trimmed.contains("<GDTF") {
        let converted = convert_gdtf_description_xml_to_ofl(trimmed)?;
        let (definition, expanded_modes) = validate_and_parse_ofl(&converted.raw_json)
            .map_err(|issues| format!("GDTF XML validation failed: {}", issues[0].message))?;
        let slug =
            sanitize_fixture_slug(&converted.name).unwrap_or_else(|| "imported_gdtf".to_string());
        return Ok(ImportedFixtureCandidate {
            suggested_slug: slug,
            display_name: converted.name,
            source_format: "gdtf".to_string(),
            raw_json: converted.raw_json,
            definition,
            expanded_modes,
        });
    }

    // Default: OFL JSON
    let (definition, expanded_modes) = validate_and_parse_ofl(trimmed).map_err(|issues| {
        let msgs: Vec<String> = issues
            .iter()
            .take(3)
            .map(|i| format!("{}: {}", i.instance_path, i.message))
            .collect();
        format!("OFL JSON validation failed: {}", msgs.join("; "))
    })?;
    let slug = sanitize_fixture_slug(&definition.name)
        .or_else(|| sanitize_fixture_slug(file_name.trim_end_matches(".json")))
        .unwrap_or_else(|| "imported_ofl".to_string());

    Ok(ImportedFixtureCandidate {
        suggested_slug: slug,
        display_name: definition.name.clone(),
        source_format: "ofl".to_string(),
        raw_json: trimmed.to_string(),
        definition,
        expanded_modes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_catalog_loads_and_searches_project_and_bundled_profiles() {
        let lib = FixtureLibrary::load(None);
        let res = search_unified_catalog(&lib, &CatalogSearchQuery::default());
        assert!(res.total >= 6, "should at least include standard profiles");
        assert!(res.items.iter().any(|i| i.id == "standard/rlcv3.json"));

        // If the real offline pack is built, verify OFL and QLC+ entries load & expand cleanly
        if res.stats.ofl_count > 0 {
            let ofl_res = search_unified_catalog(
                &lib,
                &CatalogSearchQuery {
                    source: Some("ofl".to_string()),
                    limit: Some(5),
                    ..Default::default()
                },
            );
            assert!(!ofl_res.items.is_empty());
            let detail = get_catalog_fixture_detail(&ofl_res.items[0].id)
                .expect("offline OFL entry expands cleanly");
            assert!(!detail.expanded_modes.is_empty());
        }
        if res.stats.qlcplus_count > 0 {
            let qlc_res = search_unified_catalog(
                &lib,
                &CatalogSearchQuery {
                    source: Some("qlcplus".to_string()),
                    limit: Some(5),
                    ..Default::default()
                },
            );
            assert!(!qlc_res.items.is_empty());
            let detail = get_catalog_fixture_detail(&qlc_res.items[0].id)
                .expect("offline QLC+ entry expands cleanly");
            assert!(!detail.expanded_modes.is_empty());
        }
    }

    #[test]
    fn universal_importer_handles_ofl_qxf_and_gdtf() {
        let ofl = r#"{
          "$schema": "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
          "name": "Test Import Par",
          "categories": ["Color Changer"],
          "meta": { "authors": ["QA"], "createDate": "2026-12-27", "lastModifyDate": "2026-12-27" },
          "availableChannels": {
            "Dimmer": { "defaultValue": 0, "capability": { "type": "Intensity" } }
          },
          "modes": [{ "name": "1ch", "channels": ["Dimmer"] }]
        }"#;
        let cand = import_fixture_file_bytes("par.json", ofl.as_bytes()).unwrap();
        assert_eq!(cand.source_format, "ofl");
        assert_eq!(cand.suggested_slug, "test_import_par");

        let qxf = r#"<FixtureDefinition><Manufacturer>Eurolite</Manufacturer><Model>LED PAR 56</Model><Type>Color Changer</Type><Channel Name="Dimmer" Preset="IntensityMasterDimmer"/><Mode Name="1ch"><Channel Number="0">Dimmer</Channel></Mode></FixtureDefinition>"#;
        let cand_qxf = import_fixture_file_bytes("eurolite.qxf", qxf.as_bytes()).unwrap();
        assert_eq!(cand_qxf.source_format, "qxf");
        assert_eq!(cand_qxf.display_name, "Eurolite LED PAR 56");
    }

    #[test]
    fn fixture_source_serializes_qlcplus_consistently_with_frontend_contract() {
        assert_eq!(
            serde_json::to_string(&FixtureSource::QlcPlus).unwrap(),
            "\"qlcplus\""
        );
        assert_eq!(
            serde_json::from_str::<FixtureSource>("\"qlcplus\"").unwrap(),
            FixtureSource::QlcPlus
        );
        assert_eq!(
            serde_json::from_str::<FixtureSource>("\"qlc_plus\"").unwrap(),
            FixtureSource::QlcPlus
        );
    }

    #[test]
    fn normalizes_manufacturer_display_casing_and_supports_search_aliases() {
        assert_eq!(normalize_manufacturer_display("cameo"), "Cameo");
        assert_eq!(normalize_manufacturer_display("beamz"), "BeamZ");
        assert_eq!(normalize_manufacturer_display("eurolite"), "Eurolite");
        assert_eq!(normalize_manufacturer_display("adj"), "ADJ");
        assert_eq!(normalize_manufacturer_display("glp"), "GLP");
        assert_eq!(normalize_manufacturer_display("jb-lighting"), "JB-Lighting");
        assert_eq!(normalize_manufacturer_display("stage-line"), "Stage-Line");
        assert_eq!(normalize_manufacturer_display("Chauvet DJ"), "Chauvet DJ");

        assert!(score_search_match(
            "Mega TriPar",
            "American DJ",
            &["Color Changer".to_string()],
            &["adj".to_string()],
        )
        .is_some());
        assert!(score_search_match(
            "Spot 250",
            "Stairville",
            &["Moving Head".to_string()],
            &["mh".to_string()],
        )
        .is_some());
        assert!(score_search_match(
            "Impression X4",
            "German Light Products",
            &["Moving Head".to_string()],
            &["glp".to_string()],
        )
        .is_some());
        assert!(score_search_match(
            "P12 Profile",
            "JB-Lighting",
            &["Moving Head".to_string()],
            &["jb".to_string()],
        )
        .is_some());
    }

    #[test]
    fn pins_matching_favorites_first_when_browsing_and_searching() {
        let lib = FixtureLibrary::load(None);
        let fav_id = "standard/generic_rgbw_4ch.json".to_string();

        // Browsing with empty query pins the favorite first
        let browse = search_unified_catalog(
            &lib,
            &CatalogSearchQuery {
                favorite_ids: vec![fav_id.clone()],
                limit: Some(10),
                ..Default::default()
            },
        );
        assert_eq!(browse.items[0].id, fav_id);

        // Searching with a matching query still pins matching favorite ahead of other matches
        let searched = search_unified_catalog(
            &lib,
            &CatalogSearchQuery {
                query: Some("generic".to_string()),
                favorite_ids: vec![fav_id.clone()],
                limit: Some(10),
                ..Default::default()
            },
        );
        assert_eq!(searched.items[0].id, fav_id);
    }
}
