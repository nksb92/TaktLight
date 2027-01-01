use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use thiserror::Error;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::audio::compute_sha256_hex;
use crate::ofl::library::{validate_and_parse_ofl, FixtureLibrary, FixtureOrigin};
use crate::show::xml::{deserialize_show_xml, serialize_show_xml, ShowState};

pub const BUNDLE_MANIFEST_SCHEMA_VERSION: &str = "1.0";
pub const BUNDLE_MANIFEST_PATH: &str = "manifest.json";
pub const BUNDLE_SHOW_XML_PATH: &str = "show.takt.xml";

#[derive(Debug, Error)]
pub enum BundleError {
    #[error("ZIP archive error: {0}")]
    Zip(#[from] zip::result::ZipError),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("manifest JSON error: {0}")]
    ManifestJson(#[from] serde_json::Error),

    #[error("show XML error: {0}")]
    ShowXml(String),

    #[error("missing required bundle entry '{0}'")]
    MissingEntry(String),

    #[error("unsafe archive entry path '{0}'")]
    UnsafePath(String),

    #[error("unsupported bundle manifest schema version '{0}' (expected '{BUNDLE_MANIFEST_SCHEMA_VERSION}')")]
    UnsupportedSchemaVersion(String),

    #[error("SHA-256 checksum mismatch for '{path}': expected {expected}, actual {actual}")]
    ChecksumMismatch {
        path: String,
        expected: String,
        actual: String,
    },

    #[error("bundled OFL fixture '{profile_id}' failed validation: {reason}")]
    InvalidFixture { profile_id: String, reason: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BundleFixtureEntry {
    pub profile_id: String,
    pub archive_path: String,
    pub sha256: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BundleAudioEntry {
    pub timeline_id: String,
    pub original_file: String,
    pub archive_path: String,
    pub sha256: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BundleManifest {
    pub schema_version: String,
    pub created_by: String,
    pub show_name: String,
    pub show_xml_path: String,
    pub show_xml_sha256: String,
    pub show_xml_bytes: u64,
    #[serde(default)]
    pub fixtures: Vec<BundleFixtureEntry>,
    #[serde(default)]
    pub audio_tracks: Vec<BundleAudioEntry>,
    #[serde(default)]
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BundleExportReport {
    pub show_name: String,
    pub show_xml_sha256: String,
    pub bundle_sha256: String,
    pub total_bytes: u64,
    pub fixtures_bundled: usize,
    pub audio_files_bundled: usize,
    pub missing_fixtures: Vec<String>,
    pub missing_audio: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BundleImportSummary {
    pub show_name: String,
    pub show_xml_sha256: String,
    pub fixtures_imported: Vec<String>,
    pub audio_extracted: Vec<String>,
    pub verified_sha256_count: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct BundleImportResult {
    pub show: ShowState,
    pub manifest: BundleManifest,
    pub summary: BundleImportSummary,
}

fn validate_archive_rel_path(path: &str) -> Result<(), BundleError> {
    if path.is_empty() || path.starts_with('/') || path.starts_with('\\') || path.contains('\\') {
        return Err(BundleError::UnsafePath(path.to_string()));
    }
    let p = Path::new(path);
    for comp in p.components() {
        match comp {
            Component::Normal(_) => {}
            _ => return Err(BundleError::UnsafePath(path.to_string())),
        }
    }
    Ok(())
}

fn sanitize_archive_filename(raw_name: &str, fallback_stem: &str) -> String {
    let base = raw_name
        .rsplit(['/', '\\'])
        .find(|seg| !seg.is_empty())
        .unwrap_or(fallback_stem);

    let mut out = String::with_capacity(base.len());
    for ch in base.chars() {
        if ch.is_ascii_alphanumeric() || ch == '.' || ch == '-' || ch == '_' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    let trimmed = out.trim_matches('.').trim_matches('_');
    if trimmed.is_empty() {
        fallback_stem.to_string()
    } else {
        trimmed.to_string()
    }
}

fn resolve_audio_source_path(
    file_ref: &str,
    abs_fallback: Option<&str>,
    project_dir: Option<&Path>,
) -> Option<PathBuf> {
    let trimmed = file_ref.trim();
    if !trimmed.is_empty() {
        let candidate = PathBuf::from(trimmed);
        if candidate.is_file() {
            return Some(candidate);
        }
        if let Some(base) = project_dir {
            let rel = base.join(trimmed);
            if rel.is_file() {
                return Some(rel);
            }
        }
    }
    if let Some(abs) = abs_fallback.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(abs);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

fn read_zip_entry_bytes<R: Read + std::io::Seek>(
    archive: &mut ZipArchive<R>,
    entry_path: &str,
) -> Result<Vec<u8>, BundleError> {
    validate_archive_rel_path(entry_path)?;
    let mut file = archive
        .by_name(entry_path)
        .map_err(|_| BundleError::MissingEntry(entry_path.to_string()))?;
    let mut buf = Vec::with_capacity(file.size() as usize);
    file.read_to_end(&mut buf)?;
    Ok(buf)
}

fn verify_sha256(path: &str, expected: &str, bytes: &[u8]) -> Result<(), BundleError> {
    let actual = compute_sha256_hex(bytes);
    if !actual.eq_ignore_ascii_case(expected.trim()) {
        return Err(BundleError::ChecksumMismatch {
            path: path.to_string(),
            expected: expected.to_string(),
            actual,
        });
    }
    Ok(())
}

/// Packages a `ShowState`, its referenced custom OFL `.json` fixture profiles,
/// and linked timeline audio tracks into a self-contained `.takt.zip` archive
/// with a SHA-256 verified `manifest.json`.
pub fn export_show_bundle_bytes(
    show: &ShowState,
    library: &FixtureLibrary,
    project_dir: Option<&Path>,
) -> Result<(Vec<u8>, BundleExportReport), BundleError> {
    let mut bundled_show = show.clone();
    let mut warnings = Vec::new();
    let mut missing_fixtures = Vec::new();
    let mut missing_audio = Vec::new();

    // 1. Collect referenced custom user OFL profiles (and keep embedded_fixtures populated)
    let mut fixture_payloads: BTreeMap<String, (BundleFixtureEntry, Vec<u8>)> = BTreeMap::new();
    let mut seen_profiles: BTreeSet<String> = BTreeSet::new();
    let mut used_fixture_paths: BTreeSet<String> = BTreeSet::new();

    bundled_show.embedded_fixtures.clear();

    for fx in &show.patch {
        if !seen_profiles.insert(fx.profile.clone()) {
            continue;
        }
        if let Some(detail) = library.resolve_entry(&fx.profile) {
            bundled_show
                .embedded_fixtures
                .insert(fx.profile.clone(), detail.raw_json.clone());

            if !fx.profile.starts_with("standard/")
                && (detail.summary.origin == FixtureOrigin::UserLocal
                    || fx.profile.starts_with("ofl/")
                    || fx.profile.starts_with("qlcplus/"))
            {
                let base_name = sanitize_archive_filename(&fx.profile, "fixture.json");
                let file_name = if base_name.ends_with(".json") {
                    base_name
                } else {
                    format!("{base_name}.json")
                };
                let mut archive_path = format!("fixtures/{file_name}");
                let mut suffix = 2usize;
                while !used_fixture_paths.insert(archive_path.clone()) {
                    let stem = file_name.trim_end_matches(".json");
                    archive_path = format!("fixtures/{stem}_{suffix}.json");
                    suffix += 1;
                }
                let raw_bytes = detail.raw_json.as_bytes().to_vec();
                let sha256 = compute_sha256_hex(&raw_bytes);
                let entry = BundleFixtureEntry {
                    profile_id: fx.profile.clone(),
                    archive_path: archive_path.clone(),
                    sha256,
                    bytes: raw_bytes.len() as u64,
                };
                fixture_payloads.insert(archive_path, (entry, raw_bytes));
            }
        } else if let Some(raw_json) = show.embedded_fixtures.get(&fx.profile) {
            bundled_show
                .embedded_fixtures
                .insert(fx.profile.clone(), raw_json.clone());
            if !fx.profile.starts_with("standard/") {
                let base_name = sanitize_archive_filename(&fx.profile, "fixture.json");
                let file_name = if base_name.ends_with(".json") {
                    base_name
                } else {
                    format!("{base_name}.json")
                };
                let mut archive_path = format!("fixtures/{file_name}");
                let mut suffix = 2usize;
                while !used_fixture_paths.insert(archive_path.clone()) {
                    let stem = file_name.trim_end_matches(".json");
                    archive_path = format!("fixtures/{stem}_{suffix}.json");
                    suffix += 1;
                }
                let raw_bytes = raw_json.as_bytes().to_vec();
                let sha256 = compute_sha256_hex(&raw_bytes);
                let entry = BundleFixtureEntry {
                    profile_id: fx.profile.clone(),
                    archive_path: archive_path.clone(),
                    sha256,
                    bytes: raw_bytes.len() as u64,
                };
                fixture_payloads.insert(archive_path, (entry, raw_bytes));
            }
        } else {
            missing_fixtures.push(fx.profile.clone());
            warnings.push(format!(
                "Referenced fixture profile '{}' was not found in the local library and could not be bundled.",
                fx.profile
            ));
        }
    }

    // 2. Collect and deduplicate linked audio tracks across timelines and music clips
    let mut audio_entries: Vec<BundleAudioEntry> = Vec::new();
    let mut audio_blobs: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut sha_to_archive_path: HashMap<String, String> = HashMap::new();
    let mut used_audio_paths: BTreeSet<String> = BTreeSet::new();

    for tl in &mut bundled_show.timelines {
        let mut bundle_audio_file = |original_file: &str,
                                     abs_fallback: Option<&str>,
                                     tl_id: &str|
         -> Option<(String, String)> {
            let resolved = resolve_audio_source_path(original_file, abs_fallback, project_dir);
            let Some(src_path) = resolved else {
                if !missing_audio.iter().any(|m| m == original_file) {
                    missing_audio.push(original_file.to_string());
                    warnings.push(format!(
                        "Audio file '{}' (timeline '{}') was not found on disk and was skipped.",
                        original_file, tl_id
                    ));
                }
                return None;
            };

            let bytes = match fs::read(&src_path) {
                Ok(b) => b,
                Err(err) => {
                    warnings.push(format!(
                        "Failed to read audio file '{}': {err}",
                        src_path.display()
                    ));
                    return None;
                }
            };
            let sha256 = compute_sha256_hex(&bytes);
            let archive_path = if let Some(existing) = sha_to_archive_path.get(&sha256) {
                existing.clone()
            } else {
                let clean_name = sanitize_archive_filename(
                    src_path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or(original_file),
                    "audio.wav",
                );
                let mut candidate = format!("audio/{clean_name}");
                let mut suffix = 2usize;
                while !used_audio_paths.insert(candidate.clone()) {
                    let p = Path::new(&clean_name);
                    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("audio");
                    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
                    candidate = if ext.is_empty() {
                        format!("audio/{stem}_{suffix}")
                    } else {
                        format!("audio/{stem}_{suffix}.{ext}")
                    };
                    suffix += 1;
                }
                sha_to_archive_path.insert(sha256.clone(), candidate.clone());
                audio_blobs.insert(candidate.clone(), bytes.clone());
                candidate
            };

            let already_recorded = audio_entries
                .iter()
                .any(|e| e.timeline_id == tl_id && e.archive_path == archive_path);
            if !already_recorded {
                audio_entries.push(BundleAudioEntry {
                    timeline_id: tl_id.to_string(),
                    original_file: original_file.to_string(),
                    archive_path: archive_path.clone(),
                    sha256: sha256.clone(),
                    bytes: bytes.len() as u64,
                });
            }

            Some((archive_path, sha256))
        };

        let tl_id = tl.id.clone();
        if let Some(ref mut audio_track) = tl.audio_track {
            let orig = audio_track.file.clone();
            let fallback = audio_track.abs_fallback.clone();
            if let Some((archive_path, sha256)) =
                bundle_audio_file(&orig, fallback.as_deref(), &tl_id)
            {
                audio_track.file = archive_path;
                audio_track.abs_fallback = None;
                audio_track.sha256 = Some(sha256);
            }
        }

        for track in &mut tl.tracks {
            for clip in &mut track.clips {
                if let Some(ref audio_file) = clip.audio_file.clone() {
                    let trimmed = audio_file.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    if let Some((archive_path, _)) = bundle_audio_file(trimmed, None, &tl_id) {
                        clip.audio_file = Some(archive_path);
                    }
                }
            }
        }
    }

    // 3. Serialize normalized show.takt.xml
    let show_xml =
        serialize_show_xml(&bundled_show).map_err(|e| BundleError::ShowXml(e.to_string()))?;
    let show_xml_bytes = show_xml.as_bytes();
    let show_xml_sha256 = compute_sha256_hex(show_xml_bytes);

    let manifest = BundleManifest {
        schema_version: BUNDLE_MANIFEST_SCHEMA_VERSION.to_string(),
        created_by: format!("TaktLight {}", env!("CARGO_PKG_VERSION")),
        show_name: bundled_show.name.clone(),
        show_xml_path: BUNDLE_SHOW_XML_PATH.to_string(),
        show_xml_sha256: show_xml_sha256.clone(),
        show_xml_bytes: show_xml_bytes.len() as u64,
        fixtures: fixture_payloads.values().map(|(e, _)| e.clone()).collect(),
        audio_tracks: audio_entries,
        warnings: warnings.clone(),
    };
    let manifest_json = serde_json::to_vec_pretty(&manifest)?;

    // 4. Write ZIP archive (deterministic entry order)
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut cursor);
        let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

        zip.start_file(BUNDLE_MANIFEST_PATH, deflated)?;
        zip.write_all(&manifest_json)?;

        zip.start_file(BUNDLE_SHOW_XML_PATH, deflated)?;
        zip.write_all(show_xml_bytes)?;

        for (archive_path, (_, payload)) in &fixture_payloads {
            zip.start_file(archive_path, deflated)?;
            zip.write_all(payload)?;
        }

        for (archive_path, payload) in &audio_blobs {
            // Store already-compressed audio formats without re-compressing; deflate WAV/raw
            let lower = archive_path.to_ascii_lowercase();
            let opts = if lower.ends_with(".wav") || lower.ends_with(".aiff") {
                deflated
            } else {
                stored
            };
            zip.start_file(archive_path, opts)?;
            zip.write_all(payload)?;
        }

        zip.finish()?;
    }

    let archive_bytes = cursor.into_inner();
    let bundle_sha256 = compute_sha256_hex(&archive_bytes);
    let report = BundleExportReport {
        show_name: bundled_show.name,
        show_xml_sha256,
        bundle_sha256,
        total_bytes: archive_bytes.len() as u64,
        fixtures_bundled: fixture_payloads.len(),
        audio_files_bundled: audio_blobs.len(),
        missing_fixtures,
        missing_audio,
        warnings,
    };

    Ok((archive_bytes, report))
}

pub fn export_show_bundle_to_path(
    dest_path: &Path,
    show: &ShowState,
    library: &FixtureLibrary,
    project_dir: Option<&Path>,
) -> Result<BundleExportReport, BundleError> {
    let (bytes, report) = export_show_bundle_bytes(show, library, project_dir)?;
    if let Some(parent) = dest_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    fs::write(dest_path, bytes)?;
    Ok(report)
}

/// Validates every archive entry path and SHA-256 digest inside a `.takt.zip` bundle
/// without modifying the filesystem or fixture library.
pub fn inspect_show_bundle_bytes(bytes: &[u8]) -> Result<BundleManifest, BundleError> {
    let cursor = Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor)?;

    // Reject any zip-slip or unsafe archive paths across the entire archive
    for idx in 0..archive.len() {
        let entry = archive.by_index(idx)?;
        validate_archive_rel_path(entry.name())?;
    }

    let manifest_bytes = read_zip_entry_bytes(&mut archive, BUNDLE_MANIFEST_PATH)?;
    let manifest: BundleManifest = serde_json::from_slice(&manifest_bytes)?;
    if manifest.schema_version != BUNDLE_MANIFEST_SCHEMA_VERSION {
        return Err(BundleError::UnsupportedSchemaVersion(
            manifest.schema_version,
        ));
    }

    let show_bytes = read_zip_entry_bytes(&mut archive, &manifest.show_xml_path)?;
    verify_sha256(
        &manifest.show_xml_path,
        &manifest.show_xml_sha256,
        &show_bytes,
    )?;

    for fx in &manifest.fixtures {
        let raw = read_zip_entry_bytes(&mut archive, &fx.archive_path)?;
        verify_sha256(&fx.archive_path, &fx.sha256, &raw)?;
        let raw_str = String::from_utf8(raw).map_err(|e| BundleError::InvalidFixture {
            profile_id: fx.profile_id.clone(),
            reason: format!("UTF-8 error: {e}"),
        })?;
        validate_and_parse_ofl(&raw_str).map_err(|issues| BundleError::InvalidFixture {
            profile_id: fx.profile_id.clone(),
            reason: issues
                .into_iter()
                .map(|i| format!("{}: {}", i.instance_path, i.message))
                .collect::<Vec<_>>()
                .join("; "),
        })?;
    }

    let mut verified_audio: BTreeSet<String> = BTreeSet::new();
    for audio in &manifest.audio_tracks {
        if verified_audio.insert(audio.archive_path.clone()) {
            let raw = read_zip_entry_bytes(&mut archive, &audio.archive_path)?;
            verify_sha256(&audio.archive_path, &audio.sha256, &raw)?;
        }
    }

    Ok(manifest)
}

/// Verifies SHA-256 checksums, imports bundled custom OFL profiles into `library`,
/// extracts verified audio tracks into `audio_extract_dir` (when provided), and returns
/// the ready-to-load `ShowState`.
pub fn import_show_bundle_bytes(
    bytes: &[u8],
    library: &mut FixtureLibrary,
    audio_extract_dir: Option<&Path>,
) -> Result<BundleImportResult, BundleError> {
    let manifest = inspect_show_bundle_bytes(bytes)?;
    let cursor = Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor)?;

    let mut verified_count = 1usize; // show.takt.xml already verified
    let mut warnings = manifest.warnings.clone();

    // 1. Parse & validate show.takt.xml BEFORE mutating local FixtureLibrary or extracting audio
    let show_bytes = read_zip_entry_bytes(&mut archive, &manifest.show_xml_path)?;
    let show_xml_str = String::from_utf8(show_bytes)
        .map_err(|e| BundleError::ShowXml(format!("invalid UTF-8 in show.takt.xml: {e}")))?;
    let mut show =
        deserialize_show_xml(&show_xml_str).map_err(|e| BundleError::ShowXml(e.to_string()))?;

    // 2. Read & validate all bundled OFL fixture payloads in memory before writing to disk
    let mut staged_fixtures: Vec<(String, String)> = Vec::with_capacity(manifest.fixtures.len());
    for fx in &manifest.fixtures {
        let raw = read_zip_entry_bytes(&mut archive, &fx.archive_path)?;
        let raw_str = String::from_utf8(raw).map_err(|e| BundleError::InvalidFixture {
            profile_id: fx.profile_id.clone(),
            reason: format!("UTF-8 error: {e}"),
        })?;
        serde_json::from_str::<crate::ofl::model::OflFixtureDefinition>(&raw_str).map_err(|e| {
            BundleError::InvalidFixture {
                profile_id: fx.profile_id.clone(),
                reason: e.to_string(),
            }
        })?;
        staged_fixtures.push((fx.profile_id.clone(), raw_str));
    }

    let mut fixtures_imported = Vec::new();
    for (profile_id, raw_str) in staged_fixtures {
        let is_native_catalog = (profile_id.starts_with("ofl/")
            || profile_id.starts_with("qlcplus/"))
            && library.resolve_entry(&profile_id).is_some();
        if !is_native_catalog {
            library
                .import_fixture_with_id(&profile_id, &raw_str)
                .map_err(|e| BundleError::InvalidFixture {
                    profile_id: profile_id.clone(),
                    reason: e.to_string(),
                })?;
            fixtures_imported.push(profile_id);
        }
        verified_count += 1;
    }

    // 3. Extract verified audio tracks and rewrite show paths
    let mut extracted_path_by_archive: HashMap<String, PathBuf> = HashMap::new();
    let mut audio_extracted = Vec::new();

    for audio in &manifest.audio_tracks {
        if extracted_path_by_archive.contains_key(&audio.archive_path) {
            continue;
        }
        verified_count += 1;
        if let Some(extract_root) = audio_extract_dir {
            let raw = read_zip_entry_bytes(&mut archive, &audio.archive_path)?;
            let dest = extract_root.join(&audio.archive_path);
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(&dest, &raw)?;
            let dest_str = dest.to_string_lossy().into_owned();
            extracted_path_by_archive.insert(audio.archive_path.clone(), dest);
            audio_extracted.push(dest_str);
        } else {
            warnings.push(format!(
                "No extraction directory specified; audio '{}' was verified but not extracted to disk.",
                audio.archive_path
            ));
        }
    }

    if !extracted_path_by_archive.is_empty() {
        for tl in &mut show.timelines {
            if let Some(ref mut audio_track) = tl.audio_track {
                if let Some(dest) = extracted_path_by_archive.get(&audio_track.file) {
                    let abs = dest.to_string_lossy().into_owned();
                    audio_track.file = abs.clone();
                    audio_track.abs_fallback = Some(abs);
                }
            }
            for track in &mut tl.tracks {
                for clip in &mut track.clips {
                    if let Some(ref current) = clip.audio_file {
                        if let Some(dest) = extracted_path_by_archive.get(current) {
                            clip.audio_file = Some(dest.to_string_lossy().into_owned());
                        }
                    }
                }
            }
        }
    }

    let summary = BundleImportSummary {
        show_name: show.name.clone(),
        show_xml_sha256: manifest.show_xml_sha256.clone(),
        fixtures_imported,
        audio_extracted,
        verified_sha256_count: verified_count,
        warnings,
    };

    Ok(BundleImportResult {
        show,
        manifest,
        summary,
    })
}

pub fn import_show_bundle_from_path(
    bundle_path: &Path,
    library: &mut FixtureLibrary,
    audio_extract_dir: Option<&Path>,
) -> Result<BundleImportResult, BundleError> {
    let bytes = fs::read(bundle_path)?;
    import_show_bundle_bytes(&bytes, library, audio_extract_dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::show::patch::{FixtureCalibration, FixtureInstance};
    use crate::show::spatial::GridPos;
    use crate::show::xml::{AudioTrackDef, ClipDef, TimelineDef, TrackDef, TrackType};

    fn make_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "taktlight_bundle_{label}_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn round_trips_portable_bundle_with_custom_ofl_and_audio_and_verifies_sha256() {
        let work_dir = make_temp_dir("roundtrip");
        let audio_path = work_dir.join("anthem.wav");
        let wav_payload =
            b"RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00data\x04\x00\x00\x00\x00\x00\x00\x00";
        fs::write(&audio_path, wav_payload).unwrap();

        let lib = FixtureLibrary::load_with_test_fixtures();
        let mut show = ShowState::default();
        show.name = "Touring Festival Rig".to_string();
        show.patch.push(FixtureInstance {
            id: "fx_001".to_string(),
            profile: "user/test_tube_8seg.json".to_string(),
            mode: "34ch Pixel Mode".to_string(),
            name: "Tube 1".to_string(),
            universe: 1,
            address: 1,
            channel_count: 34,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });
        show.timelines.push(TimelineDef {
            id: "tl_main".to_string(),
            name: "Main Track".to_string(),
            duration_sec: 120.0,
            audio_track: Some(AudioTrackDef {
                file: "anthem.wav".to_string(),
                abs_fallback: Some(audio_path.to_string_lossy().into_owned()),
                sha256: None,
                offset_sec: 0.0,
                transient_sensitivity: 0.65,
            }),
            tracks: vec![TrackDef {
                id: "trk_music".to_string(),
                name: "Music".to_string(),
                track_type: TrackType::Music,
                target_group: None,
                height_px: None,
                clips: vec![ClipDef {
                    audio_file: Some(audio_path.to_string_lossy().into_owned()),
                    start_sec: 0.0,
                    duration_sec: 120.0,
                    ..ClipDef::default()
                }],
            }],
            ..TimelineDef::default()
        });

        let (archive_bytes, export_report) =
            export_show_bundle_bytes(&show, &lib, Some(&work_dir)).unwrap();
        assert_eq!(export_report.fixtures_bundled, 1);
        assert_eq!(export_report.audio_files_bundled, 1); // deduplicated between audio_track & clip
        assert!(export_report.missing_audio.is_empty());
        assert!(export_report.missing_fixtures.is_empty());
        assert_eq!(export_report.bundle_sha256.len(), 64);

        // Import into a clean machine with empty user library and separate extract dir
        let extract_dir = make_temp_dir("extract");
        let mut target_lib = FixtureLibrary::load(None);
        assert!(target_lib.get_entry("user/test_tube_8seg.json").is_none());

        let imported =
            import_show_bundle_bytes(&archive_bytes, &mut target_lib, Some(&extract_dir)).unwrap();
        assert_eq!(imported.show.name, "Touring Festival Rig");
        assert!(target_lib.get_entry("user/test_tube_8seg.json").is_some());
        assert_eq!(
            imported.summary.fixtures_imported,
            vec!["user/test_tube_8seg.json"]
        );
        assert_eq!(imported.summary.audio_extracted.len(), 1);
        assert_eq!(imported.summary.verified_sha256_count, 3); // show.xml + fixture + audio

        let extracted_audio = PathBuf::from(&imported.summary.audio_extracted[0]);
        assert!(extracted_audio.is_file());
        assert_eq!(fs::read(&extracted_audio).unwrap(), wav_payload);
        assert_eq!(
            imported.show.timelines[0]
                .audio_track
                .as_ref()
                .unwrap()
                .file,
            extracted_audio.to_string_lossy()
        );
        assert_eq!(
            imported.show.timelines[0].tracks[0].clips[0]
                .audio_file
                .as_deref(),
            Some(extracted_audio.to_string_lossy().as_ref())
        );

        let _ = fs::remove_dir_all(&work_dir);
        let _ = fs::remove_dir_all(&extract_dir);
    }

    #[test]
    fn rejects_tampered_bundle_checksum() {
        let lib = FixtureLibrary::load_with_test_fixtures();
        let show = ShowState::default();
        let (archive_bytes, _) = export_show_bundle_bytes(&show, &lib, None).unwrap();

        // Rebuild archive with modified show.takt.xml but original manifest digest
        let mut reader = ZipArchive::new(Cursor::new(&archive_bytes)).unwrap();
        let manifest_bytes = read_zip_entry_bytes(&mut reader, BUNDLE_MANIFEST_PATH).unwrap();

        let mut tampered_buf = Cursor::new(Vec::new());
        {
            let mut writer = ZipWriter::new(&mut tampered_buf);
            let opts = SimpleFileOptions::default();
            writer.start_file(BUNDLE_MANIFEST_PATH, opts).unwrap();
            writer.write_all(&manifest_bytes).unwrap();
            writer.start_file(BUNDLE_SHOW_XML_PATH, opts).unwrap();
            writer
                .write_all(b"<TaktLightShow version=\"1.3\" name=\"Tampered\" bpm=\"120\"/>")
                .unwrap();
            writer.finish().unwrap();
        }

        let err = inspect_show_bundle_bytes(&tampered_buf.into_inner()).unwrap_err();
        assert!(matches!(err, BundleError::ChecksumMismatch { .. }));
    }

    #[test]
    fn rejects_zip_slip_path_traversal_entries() {
        let mut bad_buf = Cursor::new(Vec::new());
        {
            let mut writer = ZipWriter::new(&mut bad_buf);
            let opts = SimpleFileOptions::default();
            writer.start_file("../evil.txt", opts).unwrap();
            writer.write_all(b"boom").unwrap();
            writer.finish().unwrap();
        }

        let err = inspect_show_bundle_bytes(&bad_buf.into_inner()).unwrap_err();
        assert!(matches!(err, BundleError::UnsafePath(_)));
    }

    #[test]
    fn missing_audio_records_warning_without_failing_export() {
        let lib = FixtureLibrary::load(None);
        let mut show = ShowState::default();
        show.timelines.push(TimelineDef {
            id: "tl_missing".to_string(),
            name: "Missing Audio".to_string(),
            duration_sec: 30.0,
            audio_track: Some(AudioTrackDef {
                file: "does_not_exist_12345.wav".to_string(),
                abs_fallback: None,
                sha256: None,
                offset_sec: 0.0,
                transient_sensitivity: 0.65,
            }),
            ..TimelineDef::default()
        });

        let (bytes, report) = export_show_bundle_bytes(&show, &lib, None).unwrap();
        assert_eq!(report.audio_files_bundled, 0);
        assert_eq!(report.missing_audio, vec!["does_not_exist_12345.wav"]);
        assert!(!report.warnings.is_empty());

        let manifest = inspect_show_bundle_bytes(&bytes).unwrap();
        assert!(manifest.audio_tracks.is_empty());
    }

    #[test]
    fn bundles_native_ofl_catalog_profile_for_portability_without_polluting_user_library() {
        use crate::ofl::catalog::{search_unified_catalog, CatalogSearchQuery};
        let lib = FixtureLibrary::load(None);
        let ofl_res = search_unified_catalog(
            &lib,
            &CatalogSearchQuery {
                source: Some("ofl".to_string()),
                limit: Some(1),
                ..Default::default()
            },
        );
        let Some(first) = ofl_res.items.first() else {
            return;
        };
        let first_mode = &first.modes[0];
        let mut show = ShowState::default();
        show.patch.push(FixtureInstance {
            id: "fx_ofl".to_string(),
            profile: first.id.clone(),
            mode: first_mode.name.clone(),
            name: "Catalog Wash".to_string(),
            universe: 1,
            address: 1,
            channel_count: first_mode.channel_count as u16,
            grid_pos: GridPos::default(),
            calibration: FixtureCalibration::default(),
            role: None,
            stage_bounds: Default::default(),
        });

        let (bytes, report) = export_show_bundle_bytes(&show, &lib, None).unwrap();
        assert_eq!(report.fixtures_bundled, 1);
        assert!(report.missing_fixtures.is_empty());

        let mut target_lib = FixtureLibrary::load(None);
        let imported = import_show_bundle_bytes(&bytes, &mut target_lib, None).unwrap();
        assert_eq!(imported.show.patch[0].profile, first.id);
        assert!(
            imported.summary.fixtures_imported.is_empty(),
            "native catalog profiles should not be copied into user library on import"
        );
        assert!(target_lib.get_entry(&first.id).is_none());
        assert!(target_lib.resolve_entry(&first.id).is_some());
    }
}
