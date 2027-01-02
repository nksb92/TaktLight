use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use ts_rs::TS;

use crate::fx::scene::{ActiveSceneInstance, TapSyncMode};
use crate::protocol::dmx_input::{
    DmxInputConfig, DmxInputProtocol, DmxInputStatus, DmxInputTriggerRule, DmxInputTriggerTarget,
    DmxInputUniverseRoute, DmxMergeMode,
};
use crate::protocol::streamdeck::{
    StreamDeckConfig, StreamDeckDeviceInfo, StreamDeckModel, StreamDeckStatus,
};
use crate::show::xml::{
    AutomationCurveDef, AutomationKeyframeDef, AutomationTarget, BeamPaletteDef, ColorPaletteDef,
    DimmerPaletteDef, DmxChannelRef, DurationUnit, FixtureGroupDef, FxBlockDef, FxElementDef,
    KeyframeInterpolation, LiveColorListDef, LiveColorSwatchDef, LiveFaderDef, LiveFaderSource,
    LiveLabelAlign, LiveLabelFontSize, LiveTabDef, LiveTabItemDef, LiveTabItemKind,
    LiveTabSectionDef, LiveTabTriggerMode, PositionFixtureOverride, PositionPaletteDef,
    RawDmxMergeMode, SceneDef, SceneSequenceStepDef, SceneStackEntryDef, SequencePlaybackMode,
    StepPhaserStepDef, TempoPointDef, TimelineMarkerDef, TrackType,
};
use crate::state::cue_list::{ActiveCueStep, ColorMixOverride, CueListRuntime};
use crate::state::runtime::{
    AimHighlightRuntime, CalibrationPreviewRuntime, LiveBeamOverride, LivePositionOverride,
};
use crate::sync::osc::{OscConfig, OscStatus};

fn generated_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("src")
        .join("types")
        .join("generated")
}

fn export_all_pilot_types(dir: &Path) {
    fs::create_dir_all(dir).expect("create ts generated dir");
    ColorPaletteDef::export_all_to(dir).unwrap();
    DimmerPaletteDef::export_all_to(dir).unwrap();
    PositionFixtureOverride::export_all_to(dir).unwrap();
    PositionPaletteDef::export_all_to(dir).unwrap();
    BeamPaletteDef::export_all_to(dir).unwrap();
    DurationUnit::export_all_to(dir).unwrap();
    SequencePlaybackMode::export_all_to(dir).unwrap();
    SceneSequenceStepDef::export_all_to(dir).unwrap();
    SceneStackEntryDef::export_all_to(dir).unwrap();
    StepPhaserStepDef::export_all_to(dir).unwrap();
    FxElementDef::export_all_to(dir).unwrap();
    FixtureGroupDef::export_all_to(dir).unwrap();
    FxBlockDef::export_all_to(dir).unwrap();
    SceneDef::export_all_to(dir).unwrap();
    DmxChannelRef::export_all_to(dir).unwrap();
    RawDmxMergeMode::export_all_to(dir).unwrap();
    LiveFaderSource::export_all_to(dir).unwrap();
    LiveFaderDef::export_all_to(dir).unwrap();
    LiveColorSwatchDef::export_all_to(dir).unwrap();
    LiveColorListDef::export_all_to(dir).unwrap();
    LiveTabTriggerMode::export_all_to(dir).unwrap();
    LiveTabItemKind::export_all_to(dir).unwrap();
    LiveLabelFontSize::export_all_to(dir).unwrap();
    LiveLabelAlign::export_all_to(dir).unwrap();
    LiveTabSectionDef::export_all_to(dir).unwrap();
    LiveTabItemDef::export_all_to(dir).unwrap();
    LiveTabDef::export_all_to(dir).unwrap();
    ColorMixOverride::export_all_to(dir).unwrap();
    ActiveCueStep::export_all_to(dir).unwrap();
    CueListRuntime::export_all_to(dir).unwrap();
    TempoPointDef::export_all_to(dir).unwrap();
    TrackType::export_all_to(dir).unwrap();
    AutomationTarget::export_all_to(dir).unwrap();
    KeyframeInterpolation::export_all_to(dir).unwrap();
    AutomationKeyframeDef::export_all_to(dir).unwrap();
    AutomationCurveDef::export_all_to(dir).unwrap();
    TimelineMarkerDef::export_all_to(dir).unwrap();
    TapSyncMode::export_all_to(dir).unwrap();
    ActiveSceneInstance::export_all_to(dir).unwrap();
    LivePositionOverride::export_all_to(dir).unwrap();
    LiveBeamOverride::export_all_to(dir).unwrap();
    CalibrationPreviewRuntime::export_all_to(dir).unwrap();
    AimHighlightRuntime::export_all_to(dir).unwrap();
    StreamDeckModel::export_all_to(dir).unwrap();
    StreamDeckDeviceInfo::export_all_to(dir).unwrap();
    StreamDeckConfig::export_all_to(dir).unwrap();
    StreamDeckStatus::export_all_to(dir).unwrap();
    OscConfig::export_all_to(dir).unwrap();
    OscStatus::export_all_to(dir).unwrap();
    DmxInputProtocol::export_all_to(dir).unwrap();
    DmxMergeMode::export_all_to(dir).unwrap();
    DmxInputUniverseRoute::export_all_to(dir).unwrap();
    DmxInputTriggerTarget::export_all_to(dir).unwrap();
    DmxInputTriggerRule::export_all_to(dir).unwrap();
    DmxInputConfig::export_all_to(dir).unwrap();
    DmxInputStatus::export_all_to(dir).unwrap();

    // Generate deterministic barrel index.ts
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .filter_map(|entry| {
            let path = entry.ok()?.path();
            if path.extension()?.to_str()? == "ts" {
                let stem = path.file_stem()?.to_str()?.to_string();
                if stem != "index" {
                    return Some(stem);
                }
            }
            None
        })
        .collect();
    names.sort();

    let mut index = String::from(
        "// Auto-generated by taktlight-engine ts-rs bindings. Do not edit manually.\n",
    );
    for name in &names {
        index.push_str(&format!("export type {{ {name} }} from \"./{name}\";\n"));
    }
    fs::write(dir.join("index.ts"), index).expect("write index.ts");
}

fn read_dir_ts_files(dir: &Path) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return map;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) == Some("ts") {
            if let (Some(name), Ok(content)) = (
                p.file_name().and_then(|n| n.to_str()),
                fs::read_to_string(&p),
            ) {
                map.insert(name.to_string(), content.replace("\r\n", "\n"));
            }
        }
    }
    map
}

/// Generates or verifies TypeScript DTO bindings in `src/types/generated/`.
/// Run with `UPDATE_TS_BINDINGS=1 cargo test -p taktlight-engine ts_bindings` to regenerate.
#[test]
fn ts_bindings_are_in_sync() {
    let committed_dir = generated_dir();
    if std::env::var("UPDATE_TS_BINDINGS").as_deref() == Ok("1") {
        export_all_pilot_types(&committed_dir);
        return;
    }

    let tmp_dir = std::env::temp_dir().join(format!(
        "taktlight_ts_bindings_{}_{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    export_all_pilot_types(&tmp_dir);

    let expected = read_dir_ts_files(&tmp_dir);
    let _ = fs::remove_dir_all(&tmp_dir);
    let actual = read_dir_ts_files(&committed_dir);

    assert_eq!(
        actual, expected,
        "TypeScript bindings in src/types/generated/ are out of sync with Rust DTOs. \
         Regenerate with: UPDATE_TS_BINDINGS=1 cargo test -p taktlight-engine ts_bindings_are_in_sync"
    );
}
