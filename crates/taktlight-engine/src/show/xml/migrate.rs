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
