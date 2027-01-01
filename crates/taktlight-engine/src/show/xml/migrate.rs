// =========================================================================
// Migration & Version Helpers
// =========================================================================

pub(super) fn parse_version_tuple(v: &str) -> (u32, u32) {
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

pub(super) fn extract_root_version(xml: &str) -> Option<String> {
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

/// Migrates legacy pre-v1.7 scene priority values onto the normal Pass 1 band (`1..=7`)
/// of the unified Drop 12 `0..=10` scale:
/// - unset/default `<= 0` and legacy default `8..=11` (e.g. `10`) map to `5` (`DEFAULT_SCENE_PRIORITY`)
/// - relative ordering across legacy shows (`5 < 10 < 15 < 20`) is preserved (`4 < 5 < 6 < 7`)
/// - pre-v1.7 scenes are never accidentally promoted into the new Pass 2 override tier (`8..=10`).
pub fn migrate_legacy_priority(raw_priority: i32) -> i32 {
    match raw_priority {
        ..=0 => super::types::DEFAULT_SCENE_PRIORITY,
        1..=3 => raw_priority,
        4..=7 => 4,
        8..=11 => super::types::DEFAULT_SCENE_PRIORITY,
        12..=17 => 6,
        _ => 7,
    }
}
