use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use super::energy::{EnergyEstimatorConfig, EnergyReading, EnergyTier, MusicEnergyEstimator};
use super::live::LiveAudioMetrics;
use crate::mixer::color::{oklab_distance, parse_hex_to_oklab};
use crate::show::patch::FixtureRole;
use crate::state::plan::CompiledFixture;

pub const DEFAULT_AUTOPILOT_BANK: &str = "__autopilot__";
pub const DEFAULT_AUTOPILOT_COLOR_BANK: &str = "__autopilot_color__";
pub const IMPLICIT_GENERIC_ROLE_GROUP: &str = "__role_generic";

fn default_true() -> bool {
    true
}

fn default_silence_threshold() -> f32 {
    0.06
}

fn default_low_to_med() -> f32 {
    0.26
}

fn default_med_to_high() -> f32 {
    0.70
}

fn default_hysteresis() -> f32 {
    0.05
}

fn default_attack_sec() -> f32 {
    0.55
}

fn default_release_sec() -> f32 {
    2.8
}

fn default_agc_window_sec() -> f32 {
    18.0
}

fn default_palette_fade_sec() -> f32 {
    0.8
}

fn default_fallback_bpm() -> f32 {
    120.0
}

fn default_target_bank() -> String {
    DEFAULT_AUTOPILOT_BANK.to_string()
}

fn default_kick_flash_divider() -> u8 {
    4
}

fn default_style_adaptation() -> f32 {
    0.45
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EnergyTierRuleDef {
    #[serde(default)]
    pub scene_ids: Vec<String>,
    #[serde(default)]
    pub palette_ids: Vec<String>,
    #[serde(default)]
    pub keep_baked_scene_colors: bool,
    #[serde(default)]
    pub effect_rotate_beats: f32,
    #[serde(default)]
    pub color_rotate_beats: f32,
    #[serde(default)]
    pub effect_rotate_auto: bool,
    #[serde(default)]
    pub color_rotate_auto: bool,
    #[serde(default)]
    pub speed_multiplier: Option<f32>,
    #[serde(default)]
    pub transition_fade_sec: Option<f32>,
    #[serde(default)]
    pub kick_flash_enabled: Option<bool>,
    #[serde(default = "default_kick_flash_divider")]
    pub kick_flash_divider: u8,
    #[serde(default)]
    pub dimmer_ceiling: Option<f32>,
}

impl Default for EnergyTierRuleDef {
    fn default() -> Self {
        Self::for_tier(EnergyTier::Medium)
    }
}

impl EnergyTierRuleDef {
    pub fn for_tier(tier: EnergyTier) -> Self {
        match tier {
            EnergyTier::Silence => Self {
                scene_ids: Vec::new(),
                palette_ids: Vec::new(),
                keep_baked_scene_colors: false,
                effect_rotate_beats: 0.0,
                color_rotate_beats: 0.0,
                effect_rotate_auto: false,
                color_rotate_auto: false,
                speed_multiplier: None,
                transition_fade_sec: Some(2.0),
                kick_flash_enabled: Some(false),
                kick_flash_divider: 4,
                dimmer_ceiling: Some(0.35),
            },
            EnergyTier::Low => Self {
                scene_ids: Vec::new(),
                palette_ids: Vec::new(),
                keep_baked_scene_colors: false,
                effect_rotate_beats: 32.0,
                color_rotate_beats: 64.0,
                effect_rotate_auto: true,
                color_rotate_auto: true,
                speed_multiplier: None,
                transition_fade_sec: Some(1.6),
                kick_flash_enabled: Some(false),
                kick_flash_divider: 4,
                dimmer_ceiling: None,
            },
            EnergyTier::Medium => Self {
                scene_ids: Vec::new(),
                palette_ids: Vec::new(),
                keep_baked_scene_colors: false,
                effect_rotate_beats: 16.0,
                color_rotate_beats: 32.0,
                effect_rotate_auto: true,
                color_rotate_auto: true,
                speed_multiplier: None,
                transition_fade_sec: Some(0.8),
                kick_flash_enabled: None,
                kick_flash_divider: 4,
                dimmer_ceiling: None,
            },
            EnergyTier::High => Self {
                scene_ids: Vec::new(),
                palette_ids: Vec::new(),
                keep_baked_scene_colors: false,
                effect_rotate_beats: 16.0,
                color_rotate_beats: 32.0,
                effect_rotate_auto: true,
                color_rotate_auto: true,
                speed_multiplier: None,
                transition_fade_sec: Some(0.25),
                kick_flash_enabled: None,
                kick_flash_divider: 8,
                dimmer_ceiling: None,
            },
        }
    }
}

/// Computes a musical power-of-2 phrase rotation length automatically from the active energy tier,
/// BPM, rolling musical texture, and a deterministic step seed.
///
/// - `EnergyTier::Silence` always returns `0.0` (hold).
/// - FX rotates on `[8, 16, 32, 64]` beat phrases; Colors rotate ~2x slower on `[16, 32, 64, 128]`.
/// - Slower tempos (< ~95 BPM) shorten beat counts so looks don't drag in wall-clock time;
///   faster tempos (> ~145 BPM) lengthen beat counts so transitions aren't frantic.
/// - `style_axis` (-1.0..+1.0) and `onset_density` (0..1) nudge pacing, while `seed` adds
///   deterministic phrase-to-phrase organic variation between adjacent phrase lengths.
pub fn resolve_auto_rotate_beats(
    tier: EnergyTier,
    bpm: f32,
    style_axis: f32,
    onset_density: f32,
    is_color: bool,
    seed: u64,
) -> f64 {
    const LADDER: [f64; 6] = [4.0, 8.0, 16.0, 32.0, 64.0, 128.0];
    let base: f64 = match tier {
        EnergyTier::Silence => return 0.0,
        EnergyTier::Low => 3.0,
        EnergyTier::Medium => 2.0,
        EnergyTier::High => 1.4,
    };
    let color_offset = if is_color { 1.0 } else { 0.0 };
    let safe_bpm = if bpm.is_finite() && bpm > 20.0 {
        f64::from(bpm.clamp(40.0, 240.0))
    } else {
        120.0
    };
    let bpm_shift = (safe_bpm / 120.0).log2() * 0.75;
    let texture_shift = -f64::from(style_axis.clamp(-1.0, 1.0)) * 0.25
        - (f64::from(onset_density.clamp(0.0, 1.0)) - 0.5) * 0.35;

    // SplitMix64 hash -> deterministic uniform variation in [-0.45, +0.45]
    let mut z = seed.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^= z >> 31;
    let unit = ((z >> 11) as f64) / ((1u64 << 53) as f64); // [0.0, 1.0)
    let jitter = (unit - 0.5) * 0.90;

    let raw_idx = (base + color_offset + bpm_shift + texture_shift + jitter).round() as isize;
    let (min_idx, max_idx) = if is_color {
        (2isize, 5isize)
    } else {
        (1isize, 4isize)
    };
    let idx = raw_idx.clamp(min_idx, max_idx) as usize;
    LADDER[idx]
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
pub struct PaletteMoodScore {
    pub warmth: f32,
    pub chroma: f32,
    pub contrast: f32,
    pub is_alert_strobe: bool,
}

/// Scores a `ColorPaletteDef` in OKLAB for genre/energy mood matching.
pub fn score_palette_mood(pal: &crate::show::xml::ColorPaletteDef) -> PaletteMoodScore {
    let stops: Vec<[f32; 3]> = pal
        .effective_colors()
        .iter()
        .filter_map(|h| parse_hex_to_oklab(h))
        .collect();
    if stops.is_empty() {
        return PaletteMoodScore::default();
    }
    let mut sum_chroma = 0.0f32;
    let mut sum_warmth = 0.0f32;
    let mut has_red = false;
    let mut has_blue = false;
    for &lab in &stops {
        let chroma = (lab[1] * lab[1] + lab[2] * lab[2]).sqrt();
        sum_chroma += (chroma / 0.28).clamp(0.0, 1.0);
        sum_warmth += (0.5 + (0.6 * lab[1] + 1.0 * lab[2]) * 2.2).clamp(0.0, 1.0);
        if lab[1] > 0.14 && lab[2] > 0.04 {
            has_red = true;
        }
        if lab[2] < -0.14 {
            has_blue = true;
        }
    }
    let n = stops.len() as f32;
    let mut max_dist = 0.0f32;
    for i in 0..stops.len() {
        for j in (i + 1)..stops.len() {
            max_dist = max_dist.max(oklab_distance(stops[i], stops[j]));
        }
    }
    let contrast = (max_dist / 0.65).clamp(0.0, 1.0);
    let lower_name = pal.name.to_ascii_lowercase();
    let is_alert_strobe = lower_name.contains("emergency")
        || lower_name.contains("police")
        || (has_red && has_blue && contrast > 0.55);

    PaletteMoodScore {
        warmth: (sum_warmth / n).clamp(0.0, 1.0),
        chroma: (sum_chroma / n).clamp(0.0, 1.0),
        contrast,
        is_alert_strobe,
    }
}

/// Runtime-resolved per-role scene pools for multi-lane procedural Auto-Pilot.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct RoleTierScenePools {
    pub silence: Vec<String>,
    pub low: Vec<String>,
    pub medium: Vec<String>,
    pub high: Vec<String>,
}

impl RoleTierScenePools {
    pub fn for_tier(&self, tier: EnergyTier) -> &[String] {
        match tier {
            EnergyTier::Silence => &self.silence,
            EnergyTier::Low => &self.low,
            EnergyTier::Medium => &self.medium,
            EnergyTier::High => &self.high,
        }
    }
}

/// Named per-show Energy Auto-Pilot mood profile persisted in `.takt.xml`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EnergyProfileDef {
    pub id: String,
    pub name: String,
    #[serde(default = "default_target_bank")]
    pub target_bank: String,
    #[serde(default = "default_silence_threshold")]
    pub silence_threshold: f32,
    #[serde(default = "default_low_to_med")]
    pub low_to_med_threshold: f32,
    #[serde(default = "default_med_to_high")]
    pub med_to_high_threshold: f32,
    #[serde(default = "default_hysteresis")]
    pub hysteresis: f32,
    #[serde(default = "default_attack_sec")]
    pub attack_sec: f32,
    #[serde(default = "default_release_sec")]
    pub release_sec: f32,
    #[serde(default = "default_agc_window_sec")]
    pub agc_window_sec: f32,
    #[serde(default = "default_palette_fade_sec")]
    pub palette_fade_sec: f32,
    #[serde(default = "default_fallback_bpm")]
    pub fallback_bpm: f32,
    #[serde(default = "default_style_adaptation")]
    pub style_adaptation: f32,
    #[serde(default)]
    pub preserve_color_scene_ids: Vec<String>,
    /// Runtime-resolved scene IDs from Studio banks tagged with the `Color` Auto-Pilot role.
    #[serde(default, skip_serializing)]
    pub color_scene_ids: Vec<String>,
    /// Runtime-resolved map of `color_scene_id -> palette_ref` so 2D color shaders follow the active Color scene.
    #[serde(default, skip_serializing)]
    pub color_scene_palettes: HashMap<String, String>,
    /// Runtime-resolved Studio bank names assigned the `Color` role (for manual live color override).
    #[serde(default, skip_serializing)]
    pub color_bank_names: Vec<String>,
    /// Runtime-resolved strobe/step-chase scene IDs excluded during beatless ambient/classical passages.
    #[serde(default, skip_serializing)]
    pub strobe_or_step_scene_ids: Vec<String>,
    /// Runtime-resolved OKLAB mood scores keyed by `palette_id`.
    #[serde(default, skip_serializing)]
    pub palette_mood_scores: HashMap<String, PaletteMoodScore>,
    /// Runtime-resolved OKLAB mood scores keyed by `color_scene_id`.
    #[serde(default, skip_serializing)]
    pub color_scene_mood_scores: HashMap<String, PaletteMoodScore>,
    /// Runtime-resolved per-fixture-role procedural scene pools (populated when patched fixtures have roles).
    #[serde(default, skip_serializing)]
    pub role_pools: BTreeMap<FixtureRole, RoleTierScenePools>,
    /// Runtime-resolved per-fixture-role color scene IDs partitioned from `autopilot_color_banks`.
    #[serde(default, skip_serializing)]
    pub role_color_scene_ids: BTreeMap<FixtureRole, Vec<String>>,
    #[serde(default = "default_silence_rule")]
    pub silence: EnergyTierRuleDef,
    #[serde(default = "default_low_rule")]
    pub low: EnergyTierRuleDef,
    #[serde(default = "default_medium_rule")]
    pub medium: EnergyTierRuleDef,
    #[serde(default = "default_high_rule")]
    pub high: EnergyTierRuleDef,
}

fn default_silence_rule() -> EnergyTierRuleDef {
    EnergyTierRuleDef::for_tier(EnergyTier::Silence)
}

fn default_low_rule() -> EnergyTierRuleDef {
    EnergyTierRuleDef::for_tier(EnergyTier::Low)
}

fn default_medium_rule() -> EnergyTierRuleDef {
    EnergyTierRuleDef::for_tier(EnergyTier::Medium)
}

fn default_high_rule() -> EnergyTierRuleDef {
    EnergyTierRuleDef::for_tier(EnergyTier::High)
}

impl Default for EnergyProfileDef {
    fn default() -> Self {
        Self::new_default("ep_default", "Default Auto-Pilot")
    }
}

impl EnergyProfileDef {
    pub fn new_default(id: impl Into<String>, name: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            target_bank: default_target_bank(),
            silence_threshold: default_silence_threshold(),
            low_to_med_threshold: default_low_to_med(),
            med_to_high_threshold: default_med_to_high(),
            hysteresis: default_hysteresis(),
            attack_sec: default_attack_sec(),
            release_sec: default_release_sec(),
            agc_window_sec: default_agc_window_sec(),
            palette_fade_sec: default_palette_fade_sec(),
            fallback_bpm: default_fallback_bpm(),
            style_adaptation: default_style_adaptation(),
            preserve_color_scene_ids: Vec::new(),
            color_scene_ids: Vec::new(),
            color_scene_palettes: HashMap::new(),
            color_bank_names: Vec::new(),
            strobe_or_step_scene_ids: Vec::new(),
            palette_mood_scores: HashMap::new(),
            color_scene_mood_scores: HashMap::new(),
            role_pools: BTreeMap::new(),
            role_color_scene_ids: BTreeMap::new(),
            silence: default_silence_rule(),
            low: default_low_rule(),
            medium: default_medium_rule(),
            high: default_high_rule(),
        }
    }

    pub fn estimator_config(&self) -> EnergyEstimatorConfig {
        EnergyEstimatorConfig {
            silence_threshold: self.silence_threshold,
            low_to_med_threshold: self.low_to_med_threshold,
            med_to_high_threshold: self.med_to_high_threshold,
            hysteresis: self.hysteresis,
            attack_sec: self.attack_sec,
            release_sec: self.release_sec,
            agc_window_sec: self.agc_window_sec,
            style_adaptation: self.style_adaptation,
        }
        .sanitized()
    }

    pub fn rule_for(&self, tier: EnergyTier) -> &EnergyTierRuleDef {
        match tier {
            EnergyTier::Silence => &self.silence,
            EnergyTier::Low => &self.low,
            EnergyTier::Medium => &self.medium,
            EnergyTier::High => &self.high,
        }
    }

    pub fn effective_bank(&self) -> &str {
        let trimmed = self.target_bank.trim();
        if trimmed.is_empty() {
            DEFAULT_AUTOPILOT_BANK
        } else {
            trimmed
        }
    }
}

/// Extracts the primary `ColorPalette` reference used by a scene's color FX blocks (if any),
/// allowing active 2D color shaders to re-skin cleanly to a Studio Color bank scene.
pub fn extract_scene_palette_ref(
    scene: &crate::show::xml::SceneDef,
    fx_library: &[crate::show::xml::FxBlockDef],
) -> Option<String> {
    use crate::show::xml::FxElementDef;
    for bref in &scene.block_refs {
        if let Some(block) = fx_library.iter().find(|b| b.id == *bref) {
            for el in &block.elements {
                match el {
                    FxElementDef::StaticTrait {
                        trait_name,
                        palette_ref,
                        ..
                    }
                    | FxElementDef::Curve1D {
                        trait_name,
                        palette_ref,
                        ..
                    }
                    | FxElementDef::StepChase {
                        trait_name,
                        palette_ref,
                        ..
                    }
                    | FxElementDef::SpatialShader2D {
                        trait_name,
                        palette_ref,
                        ..
                    } if trait_name.eq_ignore_ascii_case("color") => {
                        if let Some(pid) = palette_ref
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                        {
                            return Some(pid.to_string());
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    None
}

/// Builds the show's single effective Auto-Pilot configuration, automatically populating each
/// tier's FX pool from `bank_energy_tiers` and the dual-layer Color pool from `autopilot_color_banks`.
/// Falls back to auto-classifying authored scenes (Tier 2) or built-in procedural rig assets (Tier 3)
/// when no explicit bank tags or legacy tier pools are configured.
pub fn resolve_show_autopilot_profile(
    profiles: &[EnergyProfileDef],
    scenes: &[crate::show::xml::SceneDef],
    fx_library: &[crate::show::xml::FxBlockDef],
    bank_energy_tiers: &std::collections::BTreeMap<String, EnergyTier>,
    autopilot_color_banks: &[String],
) -> EnergyProfileDef {
    resolve_show_autopilot_profile_with_assets(
        profiles,
        scenes,
        fx_library,
        &[],
        bank_energy_tiers,
        autopilot_color_banks,
        0,
    )
}

/// Generates internal procedural FX blocks, scenes, and fallback OKLAB palettes for zero-config
/// Auto-Pilot playback on newly patched rigs (never persisted to `ShowState` / `.takt.xml`).
pub fn build_procedural_autopilot_assets(
    cell_count: usize,
    existing_palette_ids: &[String],
) -> (
    Vec<crate::show::xml::FxBlockDef>,
    Vec<crate::show::xml::SceneDef>,
    Vec<crate::show::xml::ColorPaletteDef>,
) {
    build_generic_procedural_autopilot_assets(cell_count, existing_palette_ids, "all", true)
}

/// Generates internal procedural FX blocks, scenes, and fallback OKLAB palettes taking per-fixture
/// `FixtureRole` assignments into account. When all fixtures have `role == None`, delegates to the
/// legacy `"all"` global asset set with zero behavioral change.
pub fn build_procedural_autopilot_assets_for_roles(
    fixtures: &[CompiledFixture],
    total_cell_count: usize,
    existing_palette_ids: &[String],
) -> (
    Vec<crate::show::xml::FxBlockDef>,
    Vec<crate::show::xml::SceneDef>,
    Vec<crate::show::xml::ColorPaletteDef>,
) {
    let has_any_role = fixtures.iter().any(|f| f.role.is_some());
    if !has_any_role {
        return build_procedural_autopilot_assets(total_cell_count, existing_palette_ids);
    }

    use crate::show::xml::{DurationUnit, FxBlockDef, FxElementDef, SceneDef};

    let mut role_cells: BTreeMap<FixtureRole, usize> = BTreeMap::new();
    let mut generic_cells: usize = 0;
    for fx in fixtures {
        let count = fx.cell_count.max(1) as usize;
        match fx.role {
            Some(r) => *role_cells.entry(r).or_insert(0) += count,
            None => generic_cells += count,
        }
    }

    let (_, _, fallback_palettes) = build_generic_procedural_autopilot_assets(
        total_cell_count,
        existing_palette_ids,
        "all",
        true,
    );
    let default_pal = existing_palette_ids
        .first()
        .cloned()
        .unwrap_or_else(|| "__auto_pal_warm".to_string());

    let mut blocks: Vec<FxBlockDef> = Vec::new();
    let mut scenes: Vec<SceneDef> = Vec::new();

    if generic_cells > 0 {
        let (gen_blocks, gen_scenes, _) = build_generic_procedural_autopilot_assets(
            generic_cells,
            existing_palette_ids,
            IMPLICIT_GENERIC_ROLE_GROUP,
            false,
        );
        blocks.extend(gen_blocks);
        scenes.extend(gen_scenes);
    }

    let make_curve = |trait_name: &str,
                      waveform: &str,
                      amplitude: f32,
                      offset: f32,
                      rate_beats: f32,
                      phase_spread_deg: f32,
                      duty: Option<f32>|
     -> FxElementDef {
        FxElementDef::Curve1D {
            trait_name: trait_name.into(),
            op: "htp".into(),
            waveform: waveform.into(),
            amplitude,
            offset,
            rate_beats: Some(rate_beats),
            speed_hz: None,
            rate_cycles: None,
            phase_deg: 0.0,
            phase_spread_deg,
            duty,
            grayscale: false,
            color_width: 1.0,
            gradient: 1.0,
            angle_deg: 0.0,
            fx_kind_tag: None,
            inline_colors: Vec::new(),
            value_stops: Vec::new(),
            palette_ref: None,
            order: None,
        }
    };

    let make_shader = |shader: &str, rate_beats: f32| -> FxElementDef {
        FxElementDef::SpatialShader2D {
            trait_name: "color".into(),
            op: "ltp".into(),
            shader: shader.into(),
            palette_ref: Some(default_pal.clone()),
            rate_beats: Some(rate_beats),
            speed_hz: None,
            rate_cycles: None,
            phase_offset: None,
            spatial_freq: 1.0,
            color_width: 1.0,
            gradient: 1.0,
            grayscale: false,
            transform: None,
            inline_colors: Vec::new(),
            value_stops: Vec::new(),
            direction_deg: 0.0,
            center_x: 0.5,
            center_y: 0.5,
            box_half_x: Some(2.0),
            box_half_y: Some(2.0),
        }
    };

    let make_inline_color = |hex_start: &str, hex_end: &str| -> FxElementDef {
        FxElementDef::StaticTrait {
            trait_name: "color".into(),
            op: "ltp".into(),
            target_group: None,
            palette_ref: None,
            value_start: Some(0.0),
            value_end: Some(1.0),
            hex_start: Some(hex_start.into()),
            hex_end: Some(hex_end.into()),
            shutter_mode: None,
            order: None,
        }
    };

    let mut push_role_defs = |role: FixtureRole, defs: Vec<(&str, &str, Vec<FxElementDef>)>| {
        let target_group = role.implicit_group_id();
        let bank_name = role.autopilot_bank_name();
        for (id, name, elements) in defs {
            let block_id = format!("{id}_blk");
            blocks.push(FxBlockDef {
                id: block_id.clone(),
                name: format!("{name} FX"),
                target_group: Some(target_group.into()),
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements,
            });
            scenes.push(SceneDef {
                id: id.into(),
                name: name.into(),
                bank: Some(bank_name.into()),
                target_group: Some(target_group.into()),
                priority: crate::show::xml::DEFAULT_SCENE_PRIORITY,
                fade_in_sec: 0.3,
                fade_out_sec: 0.3,
                duration_value: 4.0,
                duration_unit: DurationUnit::Beats,
                block_refs: vec![block_id],
                timeline_ref: None,
                flash_mode: false,
            });
        }
    };

    if let Some(&cells) = role_cells.get(&FixtureRole::Wash) {
        let spread = if cells > 1 { 60.0 } else { 0.0 };
        let wide_spread = if cells > 1 { 120.0 } else { 0.0 };
        push_role_defs(
            FixtureRole::Wash,
            vec![
                (
                    "__auto_wash_idle_glow",
                    "Wash Idle Glow",
                    vec![
                        make_curve("dimmer", "sine", 0.06, 0.10, 16.0, 0.0, None),
                        make_shader("plasma", 32.0),
                    ],
                ),
                (
                    "__auto_wash_low_breathe",
                    "Wash Smooth Breathe",
                    vec![
                        make_curve("dimmer", "sine", 0.22, 0.30, 12.0, spread * 0.5, None),
                        make_shader("plasma", 24.0),
                    ],
                ),
                (
                    "__auto_wash_low_drift",
                    "Wash Slow Drift",
                    vec![
                        make_curve("dimmer", "sine", 0.18, 0.38, 16.0, spread, None),
                        make_shader("linear_sweep", 24.0),
                    ],
                ),
                (
                    "__auto_wash_med_swell",
                    "Wash Warm Swell",
                    vec![
                        make_curve("dimmer", "sine", 0.38, 0.45, 8.0, spread, None),
                        make_shader("linear_sweep", 16.0),
                    ],
                ),
                (
                    "__auto_wash_med_glide",
                    "Wash Color Glide",
                    vec![
                        make_curve(
                            "dimmer",
                            "triangle",
                            0.30,
                            0.52,
                            8.0,
                            wide_spread * 0.75,
                            None,
                        ),
                        make_shader("plasma", 12.0),
                    ],
                ),
                (
                    "__auto_wash_high_pulse",
                    "Wash Beat Swell",
                    vec![
                        make_curve("dimmer", "sine", 0.45, 0.50, 4.0, spread, None),
                        make_shader("linear_sweep", 8.0),
                    ],
                ),
                (
                    "__auto_wash_high_drive",
                    "Wash High Drive",
                    vec![
                        make_curve("dimmer", "triangle", 0.50, 0.45, 2.0, wide_spread, None),
                        make_shader("radial_wave", 8.0),
                    ],
                ),
            ],
        );
    }

    if let Some(&cells) = role_cells.get(&FixtureRole::PixelBar) {
        let multi = cells > 1;
        let spread_low = if multi { 120.0 } else { 0.0 };
        let spread_med = if multi { 270.0 } else { 0.0 };
        let spread_high = if multi { 360.0 } else { 0.0 };
        push_role_defs(
            FixtureRole::PixelBar,
            vec![
                (
                    "__auto_pixel_idle_drift",
                    "Pixel Idle Drift",
                    vec![
                        make_curve("dimmer", "sine", 0.08, 0.10, 16.0, spread_low, None),
                        make_shader("plasma", 32.0),
                    ],
                ),
                (
                    "__auto_pixel_low_drift",
                    "Pixel Low Drift",
                    vec![
                        make_curve("dimmer", "sine", 0.28, 0.30, 8.0, spread_low * 1.5, None),
                        make_shader("plasma", 16.0),
                    ],
                ),
                (
                    "__auto_pixel_low_wave",
                    "Pixel Low Wave",
                    vec![
                        make_curve("dimmer", "sine", 0.35, 0.25, 8.0, spread_med, None),
                        make_shader("linear_sweep", 16.0),
                    ],
                ),
                (
                    "__auto_pixel_med_chase",
                    "Pixel Step Chase",
                    vec![
                        if multi {
                            FxElementDef::StepChase {
                                trait_name: "dimmer".into(),
                                op: "htp".into(),
                                step_beats: Some(4.0),
                                speed_hz: None,
                                rate_cycles: None,
                                one_way: true,
                                pixels_on: None,
                                active_ratio: Some(0.35),
                                fade: 0.7,
                                amplitude: 0.9,
                                palette_ref: None,
                                chase_color_hex: None,
                                bg_color_hex: None,
                                chase_colors: Vec::new(),
                                color_mode: None,
                                lead_fade: None,
                                tail_fade: None,
                                order: None,
                            }
                        } else {
                            make_curve("dimmer", "triangle", 0.65, 0.25, 2.0, 0.0, None)
                        },
                        make_shader("plasma", 8.0),
                    ],
                ),
                (
                    "__auto_pixel_med_sweep",
                    "Pixel Pinwheel Sweep",
                    vec![
                        make_curve("dimmer", "triangle", 0.60, 0.30, 4.0, spread_med, None),
                        make_shader("pinwheel", 8.0),
                    ],
                ),
                (
                    "__auto_pixel_med_wave",
                    "Pixel Medium Wave",
                    vec![
                        make_curve("dimmer", "sine", 0.65, 0.25, 4.0, spread_high, None),
                        make_shader("linear_sweep", 8.0),
                    ],
                ),
                (
                    "__auto_pixel_high_chase",
                    "Pixel Fast Bounce",
                    vec![
                        if multi {
                            FxElementDef::StepChase {
                                trait_name: "dimmer".into(),
                                op: "htp".into(),
                                step_beats: Some(2.0),
                                speed_hz: None,
                                rate_cycles: None,
                                one_way: false,
                                pixels_on: None,
                                active_ratio: Some(0.25),
                                fade: 0.35,
                                amplitude: 1.0,
                                palette_ref: None,
                                chase_color_hex: None,
                                bg_color_hex: None,
                                chase_colors: Vec::new(),
                                color_mode: None,
                                lead_fade: None,
                                tail_fade: None,
                                order: None,
                            }
                        } else {
                            make_curve("dimmer", "pulse", 0.85, 0.15, 1.0, 0.0, Some(0.35))
                        },
                        make_shader("linear_sweep", 4.0),
                    ],
                ),
                (
                    "__auto_pixel_high_radial",
                    "Pixel Radial Burst",
                    vec![
                        make_curve("dimmer", "saw", 0.75, 0.25, 2.0, spread_high, None),
                        make_shader("radial_wave", 4.0),
                    ],
                ),
                (
                    "__auto_pixel_high_pulse",
                    "Pixel High Pulse",
                    vec![
                        make_curve("dimmer", "pulse", 0.85, 0.15, 1.0, spread_med, Some(0.30)),
                        make_shader("pinwheel", 4.0),
                    ],
                ),
            ],
        );
    }

    if role_cells.contains_key(&FixtureRole::Blinder) {
        push_role_defs(
            FixtureRole::Blinder,
            vec![
                (
                    "__auto_blinder_high_hit",
                    "Blinder Bar Punch",
                    vec![
                        make_curve("dimmer", "pulse", 0.95, 0.0, 4.0, 0.0, Some(0.22)),
                        make_inline_color("#FFE4B5", "#FFFFFF"),
                    ],
                ),
                (
                    "__auto_blinder_high_swell",
                    "Blinder Drop Swell",
                    vec![
                        make_curve("dimmer", "saw", 0.85, 0.0, 8.0, 45.0, None),
                        make_inline_color("#FFD599", "#FFF4E0"),
                    ],
                ),
            ],
        );
    }

    if role_cells.contains_key(&FixtureRole::Strobe) {
        push_role_defs(
            FixtureRole::Strobe,
            vec![
                (
                    "__auto_strobe_high_burst",
                    "Strobe Beat Burst",
                    vec![
                        make_curve("dimmer", "pulse", 1.0, 0.0, 0.5, 0.0, Some(0.18)),
                        make_inline_color("#FFFFFF", "#FFFFFF"),
                    ],
                ),
                (
                    "__auto_strobe_high_shutter",
                    "Strobe Shutter Hit",
                    vec![
                        FxElementDef::StaticTrait {
                            trait_name: "dimmer".into(),
                            op: "htp".into(),
                            target_group: None,
                            palette_ref: None,
                            value_start: Some(1.0),
                            value_end: Some(1.0),
                            hex_start: None,
                            hex_end: None,
                            shutter_mode: None,
                            order: None,
                        },
                        make_curve("strobe", "pulse", 0.65, 0.0, 2.0, 0.0, Some(0.35)),
                        make_inline_color("#FFFFFF", "#FFFFFF"),
                    ],
                ),
            ],
        );
    }

    (blocks, scenes, fallback_palettes)
}

fn build_generic_procedural_autopilot_assets(
    cell_count: usize,
    existing_palette_ids: &[String],
    target_group: &str,
    include_fallback_palettes: bool,
) -> (
    Vec<crate::show::xml::FxBlockDef>,
    Vec<crate::show::xml::SceneDef>,
    Vec<crate::show::xml::ColorPaletteDef>,
) {
    use crate::show::xml::{ColorPaletteDef, DurationUnit, FxBlockDef, FxElementDef, SceneDef};

    let fallback_palettes = if include_fallback_palettes && existing_palette_ids.is_empty() {
        vec![
            ColorPaletteDef {
                id: "__auto_pal_warm".into(),
                name: "Warm Ember Glow".into(),
                hex_start: "#FFB366".into(),
                hex_end: "#CC3300".into(),
                colors: vec!["#FFB366".into(), "#FF6622".into(), "#CC3300".into()],
            },
            ColorPaletteDef {
                id: "__auto_pal_ocean".into(),
                name: "Deep Ocean Drift".into(),
                hex_start: "#002B66".into(),
                hex_end: "#00EEFF".into(),
                colors: vec!["#002B66".into(), "#0088DD".into(), "#00EEFF".into()],
            },
            ColorPaletteDef {
                id: "__auto_pal_sunset".into(),
                name: "Sunset Amber".into(),
                hex_start: "#FF2E63".into(),
                hex_end: "#FFD166".into(),
                colors: vec!["#FF2E63".into(), "#FF7B25".into(), "#FFD166".into()],
            },
            ColorPaletteDef {
                id: "__auto_pal_cyber".into(),
                name: "Cyberpunk Ember".into(),
                hex_start: "#FF5500".into(),
                hex_end: "#2255AA".into(),
                colors: vec!["#FF5500".into(), "#2255AA".into()],
            },
            ColorPaletteDef {
                id: "__auto_pal_synthwave".into(),
                name: "Neon Synthwave".into(),
                hex_start: "#FF00AA".into(),
                hex_end: "#00E5FF".into(),
                colors: vec!["#FF00AA".into(), "#8800FF".into(), "#00E5FF".into()],
            },
            ColorPaletteDef {
                id: "__auto_pal_fire".into(),
                name: "High Energy Fire".into(),
                hex_start: "#FF1100".into(),
                hex_end: "#FFDD00".into(),
                colors: vec!["#FF1100".into(), "#FF6600".into(), "#FFDD00".into()],
            },
        ]
    } else {
        Vec::new()
    };

    let default_pal = existing_palette_ids
        .first()
        .cloned()
        .unwrap_or_else(|| "__auto_pal_warm".to_string());

    let multi = cell_count > 1;
    let spread_low = if multi { 90.0 } else { 0.0 };
    let spread_med = if multi { 180.0 } else { 0.0 };
    let spread_high = if multi { 270.0 } else { 0.0 };

    let make_curve = |waveform: &str,
                      amplitude: f32,
                      offset: f32,
                      rate_beats: f32,
                      phase_spread_deg: f32,
                      duty: Option<f32>|
     -> FxElementDef {
        FxElementDef::Curve1D {
            trait_name: "dimmer".into(),
            op: "htp".into(),
            waveform: waveform.into(),
            amplitude,
            offset,
            rate_beats: Some(rate_beats),
            speed_hz: None,
            rate_cycles: None,
            phase_deg: 0.0,
            phase_spread_deg,
            duty,
            grayscale: false,
            color_width: 1.0,
            gradient: 1.0,
            angle_deg: 0.0,
            fx_kind_tag: None,
            inline_colors: Vec::new(),
            value_stops: Vec::new(),
            palette_ref: None,
            order: None,
        }
    };

    let make_shader = |shader: &str, rate_beats: f32| -> FxElementDef {
        FxElementDef::SpatialShader2D {
            trait_name: "color".into(),
            op: "ltp".into(),
            shader: shader.into(),
            palette_ref: Some(default_pal.clone()),
            rate_beats: Some(rate_beats),
            speed_hz: None,
            rate_cycles: None,
            phase_offset: None,
            spatial_freq: 1.0,
            color_width: 1.0,
            gradient: 1.0,
            grayscale: false,
            transform: None,
            inline_colors: Vec::new(),
            value_stops: Vec::new(),
            direction_deg: 0.0,
            center_x: 0.5,
            center_y: 0.5,
            box_half_x: Some(2.0),
            box_half_y: Some(2.0),
        }
    };

    let defs: Vec<(&str, &str, Vec<FxElementDef>)> = vec![
        (
            "__auto_idle_warm",
            "Auto Idle Glow",
            vec![
                make_curve("sine", 0.08, 0.12, 16.0, spread_low, None),
                make_shader("plasma", 32.0),
            ],
        ),
        (
            "__auto_low_drift",
            "Auto Low Drift",
            vec![
                make_curve("sine", 0.25, 0.35, 8.0, spread_med, None),
                make_shader("plasma", 16.0),
            ],
        ),
        (
            "__auto_low_breathe",
            "Auto Low Breathe",
            vec![
                make_curve("sine", 0.35, 0.25, 8.0, 0.0, None),
                make_shader("linear_sweep", 16.0),
            ],
        ),
        (
            "__auto_med_wave",
            "Auto Medium Wave",
            vec![
                make_curve("sine", 0.65, 0.25, 4.0, spread_high, None),
                make_shader("linear_sweep", 8.0),
            ],
        ),
        (
            "__auto_med_chase",
            "Auto Medium Chase",
            vec![
                if multi {
                    FxElementDef::StepChase {
                        trait_name: "dimmer".into(),
                        op: "htp".into(),
                        step_beats: Some(4.0),
                        speed_hz: None,
                        rate_cycles: None,
                        one_way: true,
                        pixels_on: None,
                        active_ratio: Some(0.35),
                        fade: 0.7,
                        amplitude: 0.9,
                        palette_ref: None,
                        chase_color_hex: None,
                        bg_color_hex: None,
                        chase_colors: Vec::new(),
                        color_mode: None,
                        lead_fade: None,
                        tail_fade: None,
                        order: None,
                    }
                } else {
                    make_curve("triangle", 0.65, 0.25, 2.0, 0.0, None)
                },
                make_shader("plasma", 8.0),
            ],
        ),
        (
            "__auto_med_sweep",
            "Auto Medium Sweep",
            vec![
                make_curve("triangle", 0.55, 0.35, 4.0, spread_med, None),
                make_shader("pinwheel", 8.0),
            ],
        ),
        (
            "__auto_high_chase",
            "Auto High Chase",
            vec![
                if multi {
                    FxElementDef::StepChase {
                        trait_name: "dimmer".into(),
                        op: "htp".into(),
                        step_beats: Some(2.0),
                        speed_hz: None,
                        rate_cycles: None,
                        one_way: false,
                        pixels_on: None,
                        active_ratio: Some(0.25),
                        fade: 0.35,
                        amplitude: 1.0,
                        palette_ref: None,
                        chase_color_hex: None,
                        bg_color_hex: None,
                        chase_colors: Vec::new(),
                        color_mode: None,
                        lead_fade: None,
                        tail_fade: None,
                        order: None,
                    }
                } else {
                    make_curve("pulse", 0.85, 0.15, 1.0, 0.0, Some(0.35))
                },
                make_shader("linear_sweep", 4.0),
            ],
        ),
        (
            "__auto_high_radial",
            "Auto High Radial",
            vec![
                make_curve("saw", 0.75, 0.25, 2.0, spread_high, None),
                make_shader("radial_wave", 4.0),
            ],
        ),
        (
            "__auto_high_pulse",
            "Auto High Pulse",
            vec![
                make_curve("pulse", 0.85, 0.15, 1.0, spread_med, Some(0.30)),
                make_shader("pinwheel", 4.0),
            ],
        ),
    ];

    let mut blocks = Vec::with_capacity(defs.len());
    let mut scenes = Vec::with_capacity(defs.len());
    for (id, name, elements) in defs {
        let block_id = format!("{id}_blk");
        blocks.push(FxBlockDef {
            id: block_id.clone(),
            name: format!("{name} FX"),
            target_group: Some(target_group.into()),
            duration_beats: 4.0,
            duration_sec: None,
            loop_block: true,
            elements,
        });
        scenes.push(SceneDef {
            id: id.into(),
            name: name.into(),
            bank: Some(DEFAULT_AUTOPILOT_BANK.into()),
            target_group: Some(target_group.into()),
            priority: crate::show::xml::DEFAULT_SCENE_PRIORITY,
            fade_in_sec: 0.3,
            fade_out_sec: 0.3,
            duration_value: 4.0,
            duration_unit: DurationUnit::Beats,
            block_refs: vec![block_id],
            timeline_ref: None,
            flash_mode: false,
        });
    }

    (blocks, scenes, fallback_palettes)
}

pub(crate) fn classify_scene_intensity_and_kind(
    scene: &crate::show::xml::SceneDef,
    fx_library: &[crate::show::xml::FxBlockDef],
) -> (f32, bool, bool) {
    use crate::show::xml::FxElementDef;
    let mut has_dynamic_motion = false;
    let mut has_color_element = false;
    let mut is_strobe_or_step = false;
    let mut max_rate_score = 0.0f32;

    let lower_name = scene.name.to_ascii_lowercase();
    let lower_bank = scene.bank.as_deref().unwrap_or("").to_ascii_lowercase();
    if lower_name.contains("strobe")
        || lower_name.contains("flash")
        || lower_name.contains("blinder")
    {
        is_strobe_or_step = true;
    }

    for bref in &scene.block_refs {
        if let Some(block) = fx_library.iter().find(|b| b.id == *bref) {
            for el in &block.elements {
                match el {
                    FxElementDef::StaticTrait { trait_name, .. } => {
                        if trait_name.eq_ignore_ascii_case("color") {
                            has_color_element = true;
                        } else if trait_name.eq_ignore_ascii_case("shutter") {
                            is_strobe_or_step = true;
                            has_dynamic_motion = true;
                            max_rate_score = max_rate_score.max(0.85);
                        }
                    }
                    FxElementDef::Curve1D {
                        trait_name,
                        waveform,
                        amplitude,
                        rate_beats,
                        speed_hz,
                        ..
                    } => {
                        if trait_name.eq_ignore_ascii_case("color") {
                            has_color_element = true;
                        }
                        has_dynamic_motion = true;
                        let fast_beat = rate_beats.is_some_and(|rb| rb <= 2.5);
                        let fast_hz = speed_hz.is_some_and(|hz| hz >= 1.5);
                        let slow_beat = rate_beats.is_some_and(|rb| rb >= 8.0);
                        let wf = waveform.to_ascii_lowercase();
                        if (wf == "pulse" || wf == "square") && (fast_beat || fast_hz) {
                            is_strobe_or_step = true;
                            max_rate_score = max_rate_score.max(0.85);
                        } else if fast_beat || fast_hz {
                            max_rate_score = max_rate_score.max(0.75);
                        } else if slow_beat {
                            max_rate_score = max_rate_score.max(0.25);
                        } else {
                            max_rate_score = max_rate_score.max(0.50);
                        }
                        if *amplitude < 0.25 {
                            max_rate_score = max_rate_score.min(0.30);
                        }
                    }
                    FxElementDef::StepChase {
                        step_beats,
                        speed_hz,
                        ..
                    } => {
                        has_dynamic_motion = true;
                        is_strobe_or_step = true;
                        let fast = step_beats.is_some_and(|sb| sb <= 2.5)
                            || speed_hz.is_some_and(|hz| hz >= 1.5);
                        max_rate_score = max_rate_score.max(if fast { 0.85 } else { 0.55 });
                    }
                    FxElementDef::SpatialShader2D {
                        trait_name,
                        rate_beats,
                        speed_hz,
                        ..
                    } => {
                        if trait_name.eq_ignore_ascii_case("color") {
                            has_color_element = true;
                        }
                        has_dynamic_motion = true;
                        let fast = rate_beats.is_some_and(|rb| rb <= 4.0)
                            || speed_hz.is_some_and(|hz| hz >= 1.0);
                        let slow = rate_beats.is_some_and(|rb| rb >= 12.0);
                        max_rate_score = max_rate_score.max(if fast {
                            0.72
                        } else if slow {
                            0.25
                        } else {
                            0.48
                        });
                    }
                    FxElementDef::SceneSequence { .. } => {
                        has_dynamic_motion = true;
                        max_rate_score = max_rate_score.max(0.55);
                    }
                    FxElementDef::Motion2D {
                        rate_beats,
                        speed_hz,
                        ..
                    } => {
                        has_dynamic_motion = true;
                        let fast = rate_beats.is_some_and(|rb| rb <= 4.0)
                            || speed_hz.is_some_and(|hz| hz >= 1.0);
                        let slow = rate_beats.is_some_and(|rb| rb >= 12.0);
                        max_rate_score = max_rate_score.max(if fast {
                            0.72
                        } else if slow {
                            0.25
                        } else {
                            0.50
                        });
                    }
                    FxElementDef::Strobe { .. } => {
                        has_dynamic_motion = true;
                        max_rate_score = max_rate_score.max(0.95);
                    }
                    FxElementDef::AudioMeter { .. } => {
                        has_dynamic_motion = true;
                        max_rate_score = max_rate_score.max(0.65);
                    }
                    FxElementDef::StepPhaser {
                        rate_beats,
                        speed_hz,
                        ..
                    } => {
                        has_dynamic_motion = true;
                        let fast = rate_beats.is_some_and(|rb| rb <= 4.0)
                            || speed_hz.is_some_and(|hz| hz >= 1.0);
                        max_rate_score = max_rate_score.max(if fast { 0.72 } else { 0.45 });
                    }
                    FxElementDef::SceneStack { .. } => {
                        has_dynamic_motion = true;
                        max_rate_score = max_rate_score.max(0.60);
                    }
                }
            }
        }
    }

    if scene.timeline_ref.is_some() {
        has_dynamic_motion = true;
        max_rate_score = max_rate_score.max(0.50);
    }

    let mut score = if max_rate_score > 0.0 {
        max_rate_score
    } else {
        0.25
    };
    if lower_name.contains("idle") || lower_name.contains("ambient") || lower_bank.contains("idle")
    {
        score = (score * 0.5).min(0.22);
    } else if lower_name.contains("low")
        || lower_name.contains("slow")
        || lower_name.contains("chill")
    {
        score = (score * 0.7).min(0.32);
    } else if lower_name.contains("high")
        || lower_name.contains("drop")
        || lower_name.contains("fast")
    {
        score = score.max(0.75);
    }

    let is_static_color_only = !has_dynamic_motion && has_color_element;
    (
        score.clamp(0.0, 1.0),
        is_static_color_only,
        is_strobe_or_step,
    )
}

/// Builds the show's single effective Auto-Pilot configuration with 3-tier zero-config fallback:
/// Tier 1: Explicit `bank_energy_tiers` / legacy per-tier `scene_ids`.
/// Tier 2: Auto-classified usable authored scenes (`!block_refs.is_empty()` or `timeline_ref.is_some()`).
/// Tier 3: Built-in procedural rig archetypes (`__auto_*`) when `cell_count > 0`.
pub fn resolve_show_autopilot_profile_with_assets(
    profiles: &[EnergyProfileDef],
    scenes: &[crate::show::xml::SceneDef],
    fx_library: &[crate::show::xml::FxBlockDef],
    color_palettes: &[crate::show::xml::ColorPaletteDef],
    bank_energy_tiers: &std::collections::BTreeMap<String, EnergyTier>,
    autopilot_color_banks: &[String],
    cell_count: usize,
) -> EnergyProfileDef {
    resolve_show_autopilot_profile_with_roles(
        profiles,
        scenes,
        fx_library,
        color_palettes,
        bank_energy_tiers,
        autopilot_color_banks,
        cell_count,
        &[],
    )
}

fn default_procedural_role_pools(
    role: FixtureRole,
    strobe_or_step_scene_ids: &mut Vec<String>,
) -> RoleTierScenePools {
    match role {
        FixtureRole::Wash => RoleTierScenePools {
            silence: vec!["__auto_wash_idle_glow".into()],
            low: vec![
                "__auto_wash_low_breathe".into(),
                "__auto_wash_low_drift".into(),
            ],
            medium: vec![
                "__auto_wash_med_swell".into(),
                "__auto_wash_med_glide".into(),
            ],
            high: vec![
                "__auto_wash_high_pulse".into(),
                "__auto_wash_high_drive".into(),
            ],
        },
        FixtureRole::PixelBar => {
            for sid in ["__auto_pixel_high_chase", "__auto_pixel_high_pulse"] {
                if !strobe_or_step_scene_ids.iter().any(|s| s == sid) {
                    strobe_or_step_scene_ids.push(sid.into());
                }
            }
            RoleTierScenePools {
                silence: vec!["__auto_pixel_idle_drift".into()],
                low: vec![
                    "__auto_pixel_low_drift".into(),
                    "__auto_pixel_low_wave".into(),
                ],
                medium: vec![
                    "__auto_pixel_med_chase".into(),
                    "__auto_pixel_med_sweep".into(),
                    "__auto_pixel_med_wave".into(),
                ],
                high: vec![
                    "__auto_pixel_high_chase".into(),
                    "__auto_pixel_high_radial".into(),
                    "__auto_pixel_high_pulse".into(),
                ],
            }
        }
        FixtureRole::Blinder => RoleTierScenePools {
            silence: Vec::new(),
            low: Vec::new(),
            medium: Vec::new(),
            high: vec![
                "__auto_blinder_high_hit".into(),
                "__auto_blinder_high_swell".into(),
            ],
        },
        FixtureRole::Strobe => {
            for sid in ["__auto_strobe_high_burst", "__auto_strobe_high_shutter"] {
                if !strobe_or_step_scene_ids.iter().any(|s| s == sid) {
                    strobe_or_step_scene_ids.push(sid.into());
                }
            }
            RoleTierScenePools {
                silence: Vec::new(),
                low: Vec::new(),
                medium: Vec::new(),
                high: vec![
                    "__auto_strobe_high_burst".into(),
                    "__auto_strobe_high_shutter".into(),
                ],
            }
        }
    }
}

#[derive(Default)]
struct SceneRoleCoverage {
    roles: std::collections::BTreeSet<FixtureRole>,
    hits_generic: bool,
}

fn resolve_scene_target_roles(
    scene: &crate::show::xml::SceneDef,
    fx_library: &[crate::show::xml::FxBlockDef],
    groups: &[crate::show::xml::FixtureGroupDef],
    patch: &[crate::show::patch::FixtureInstance],
) -> SceneRoleCoverage {
    let mut cov = SceneRoleCoverage::default();
    let mut targets: Vec<&str> = Vec::new();
    let scene_tgt = scene
        .target_group
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if scene.block_refs.is_empty() {
        if let Some(t) = scene_tgt {
            targets.push(t);
        }
    } else {
        for bref in &scene.block_refs {
            let blk_tgt = fx_library
                .iter()
                .find(|b| b.id == *bref)
                .and_then(|b| b.target_group.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if let Some(t) = scene_tgt.or(blk_tgt) {
                targets.push(t);
            }
        }
    }

    let record_fixture = |fx_id: &str, cov: &mut SceneRoleCoverage| {
        if let Some(fx) = patch.iter().find(|f| f.id == fx_id) {
            match fx.role {
                Some(r) => {
                    cov.roles.insert(r);
                }
                None => cov.hits_generic = true,
            }
        }
    };

    for target in targets {
        if target.eq_ignore_ascii_case("all") || target == "*" {
            for fx in patch {
                match fx.role {
                    Some(r) => {
                        cov.roles.insert(r);
                    }
                    None => cov.hits_generic = true,
                }
            }
        } else if target == IMPLICIT_GENERIC_ROLE_GROUP {
            cov.hits_generic = true;
        } else if let Some(role) = FixtureRole::ALL
            .iter()
            .copied()
            .find(|r| r.implicit_group_id() == target)
        {
            cov.roles.insert(role);
        } else if let Some(grp) = groups.iter().find(|g| g.id == target) {
            for tref in &grp.targets {
                let fx_id = tref.split(':').next().unwrap_or(tref).trim();
                record_fixture(fx_id, &mut cov);
            }
        } else {
            let fx_id = target.split(':').next().unwrap_or(target).trim();
            record_fixture(fx_id, &mut cov);
        }
    }
    cov
}

/// Full show-aware Auto-Pilot profile resolver supporting multi-role lanes across Tier 1
/// (tagged Studio banks), Tier 2 (auto-classified authored scenes), and Tier 3 (procedural assets).
/// - Routes single-role authored scenes into their corresponding `FixtureRole` lane so heterogeneous
///   fixture groups (e.g., PixelBar tubes + Wash spots) run concurrently under Auto-Pilot.
/// - For any populated `FixtureRole` uncovered by active Tier 1/2 scenes, auto-classifies authored
///   non-color scenes targeting that role (e.g., `Spot FX` bank) or falls back to built-in procedural
///   role archetypes so categorized fixtures never sit dark.
#[allow(clippy::too_many_arguments)]
pub fn resolve_show_autopilot_profile_with_show(
    profiles: &[EnergyProfileDef],
    scenes: &[crate::show::xml::SceneDef],
    fx_library: &[crate::show::xml::FxBlockDef],
    color_palettes: &[crate::show::xml::ColorPaletteDef],
    bank_energy_tiers: &std::collections::BTreeMap<String, EnergyTier>,
    autopilot_color_banks: &[String],
    patch: &[crate::show::patch::FixtureInstance],
    groups: &[crate::show::xml::FixtureGroupDef],
    cell_count: usize,
) -> EnergyProfileDef {
    let fixture_roles: Vec<Option<FixtureRole>> = patch.iter().map(|f| f.role).collect();
    let mut prof = resolve_show_autopilot_profile_with_roles(
        profiles,
        scenes,
        fx_library,
        color_palettes,
        bank_energy_tiers,
        autopilot_color_banks,
        cell_count,
        &fixture_roles,
    );

    let present_roles: std::collections::BTreeSet<FixtureRole> =
        fixture_roles.iter().flatten().copied().collect();
    if present_roles.is_empty() {
        return prof;
    }

    // Partition Auto-Pilot Color bank scenes by target FixtureRole when roles are present
    // so multi-role color banks (e.g. `Colors` for PixelBar + `Spot Colors` for Wash) run concurrently.
    let scene_by_id: HashMap<&str, &crate::show::xml::SceneDef> =
        scenes.iter().map(|s| (s.id.as_str(), s)).collect();
    if !prof.color_scene_ids.is_empty() {
        let orig_colors = std::mem::take(&mut prof.color_scene_ids);
        let mut generic_colors: Vec<String> = Vec::new();
        for cid in orig_colors {
            if let Some(sc) = scene_by_id.get(cid.as_str()).copied() {
                let cov = resolve_scene_target_roles(sc, fx_library, groups, patch);
                if cov.roles.len() == 1 && !cov.hits_generic {
                    let role = *cov.roles.iter().next().unwrap();
                    prof.role_color_scene_ids.entry(role).or_default().push(cid);
                    continue;
                }
            }
            generic_colors.push(cid);
        }
        prof.color_scene_ids = generic_colors;
    }

    if !prof.role_pools.is_empty() {
        return prof;
    }

    // Tier 1 / Tier 2 active on a categorized rig: partition single-role scenes into role lanes
    let mut covered_roles: std::collections::BTreeSet<FixtureRole> =
        std::collections::BTreeSet::new();

    for tier in [
        EnergyTier::Silence,
        EnergyTier::Low,
        EnergyTier::Medium,
        EnergyTier::High,
    ] {
        let rule_ids = match tier {
            EnergyTier::Silence => std::mem::take(&mut prof.silence.scene_ids),
            EnergyTier::Low => std::mem::take(&mut prof.low.scene_ids),
            EnergyTier::Medium => std::mem::take(&mut prof.medium.scene_ids),
            EnergyTier::High => std::mem::take(&mut prof.high.scene_ids),
        };
        let mut remaining_generic: Vec<String> = Vec::new();
        for sid in rule_ids {
            if let Some(sc) = scene_by_id.get(sid.as_str()).copied() {
                let cov = resolve_scene_target_roles(sc, fx_library, groups, patch);
                if cov.roles.len() == 1 && !cov.hits_generic {
                    let role = *cov.roles.iter().next().unwrap();
                    let entry = prof.role_pools.entry(role).or_default();
                    match tier {
                        EnergyTier::Silence => entry.silence.push(sid),
                        EnergyTier::Low => entry.low.push(sid),
                        EnergyTier::Medium => entry.medium.push(sid),
                        EnergyTier::High => entry.high.push(sid),
                    }
                    continue;
                }
                for r in cov.roles {
                    covered_roles.insert(r);
                }
            }
            remaining_generic.push(sid);
        }
        match tier {
            EnergyTier::Silence => prof.silence.scene_ids = remaining_generic,
            EnergyTier::Low => prof.low.scene_ids = remaining_generic,
            EnergyTier::Medium => prof.medium.scene_ids = remaining_generic,
            EnergyTier::High => prof.high.scene_ids = remaining_generic,
        }
    }

    // Fill any populated role that is uncovered by active Tier 1/2 pools:
    // 1) Prefer authored non-color FX scenes in the show exclusively targeting that role.
    // 2) Otherwise fall back to built-in procedural role archetypes.
    for role in present_roles {
        if prof.role_pools.contains_key(&role) || covered_roles.contains(&role) {
            continue;
        }
        let mut authored_for_role: Vec<(String, f32, String)> = Vec::new();
        for sc in scenes {
            if sc.block_refs.is_empty() && sc.timeline_ref.is_none() {
                continue;
            }
            if let Some(bank) = sc.bank.as_deref().map(str::trim) {
                if prof.color_bank_names.iter().any(|cb| cb == bank) {
                    continue;
                }
            }
            let cov = resolve_scene_target_roles(sc, fx_library, groups, patch);
            if cov.roles.len() == 1 && cov.roles.contains(&role) && !cov.hits_generic {
                let (score, is_static_color, _) = classify_scene_intensity_and_kind(sc, fx_library);
                if !is_static_color {
                    authored_for_role.push((sc.id.clone(), score, sc.name.to_ascii_lowercase()));
                }
            }
        }

        if !authored_for_role.is_empty() {
            let mut pools = RoleTierScenePools::default();
            for (id, score, lower) in &authored_for_role {
                if *score < 0.20 || lower.contains("idle") || lower.contains("ambient") {
                    pools.silence.push(id.clone());
                } else if *score < 0.35 {
                    pools.low.push(id.clone());
                } else if *score < 0.70 {
                    pools.medium.push(id.clone());
                } else {
                    pools.high.push(id.clone());
                }
            }
            let all_ids: Vec<String> = authored_for_role
                .iter()
                .map(|(id, _, _)| id.clone())
                .collect();
            if pools.low.is_empty() {
                pools.low = if !pools.medium.is_empty() {
                    pools.medium.clone()
                } else {
                    all_ids.clone()
                };
            }
            if pools.medium.is_empty() {
                pools.medium = if !pools.low.is_empty() {
                    pools.low.clone()
                } else if !pools.high.is_empty() {
                    pools.high.clone()
                } else {
                    all_ids.clone()
                };
            }
            if pools.high.is_empty() {
                pools.high = if !pools.medium.is_empty() {
                    pools.medium.clone()
                } else {
                    all_ids.clone()
                };
            }
            if pools.silence.is_empty() && matches!(role, FixtureRole::Wash | FixtureRole::PixelBar)
            {
                if let Some(first_low) = pools.low.first() {
                    pools.silence.push(first_low.clone());
                }
            }
            prof.role_pools.insert(role, pools);
        } else {
            let pools = default_procedural_role_pools(role, &mut prof.strobe_or_step_scene_ids);
            prof.role_pools.insert(role, pools);
        }
    }

    prof
}

/// Role-aware variant of `resolve_show_autopilot_profile_with_assets`: when patched fixtures carry
/// `Some(FixtureRole)` assignments and Tier 3 procedural Auto-Pilot is active, populates per-role
/// scene pools (`prof.role_pools`) alongside the generic pool for any unassigned fixtures.
#[allow(clippy::too_many_arguments)]
pub fn resolve_show_autopilot_profile_with_roles(
    profiles: &[EnergyProfileDef],
    scenes: &[crate::show::xml::SceneDef],
    fx_library: &[crate::show::xml::FxBlockDef],
    color_palettes: &[crate::show::xml::ColorPaletteDef],
    bank_energy_tiers: &std::collections::BTreeMap<String, EnergyTier>,
    autopilot_color_banks: &[String],
    cell_count: usize,
    fixture_roles: &[Option<FixtureRole>],
) -> EnergyProfileDef {
    let mut prof = profiles
        .first()
        .cloned()
        .unwrap_or_else(|| EnergyProfileDef::new_default("ep_default", "Auto-Pilot"));

    prof.strobe_or_step_scene_ids.clear();
    for sc in scenes {
        let (_, _, is_strobe) = classify_scene_intensity_and_kind(sc, fx_library);
        if is_strobe {
            prof.strobe_or_step_scene_ids.push(sc.id.clone());
        }
    }

    prof.palette_mood_scores.clear();
    for pal in color_palettes {
        prof.palette_mood_scores
            .insert(pal.id.clone(), score_palette_mood(pal));
    }

    if !bank_energy_tiers.is_empty() {
        prof.silence.scene_ids.clear();
        prof.low.scene_ids.clear();
        prof.medium.scene_ids.clear();
        prof.high.scene_ids.clear();
        for sc in scenes {
            if let Some(bank) = sc.bank.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
                if let Some(&tier) = bank_energy_tiers.get(bank) {
                    match tier {
                        EnergyTier::Silence => prof.silence.scene_ids.push(sc.id.clone()),
                        EnergyTier::Low => prof.low.scene_ids.push(sc.id.clone()),
                        EnergyTier::Medium => prof.medium.scene_ids.push(sc.id.clone()),
                        EnergyTier::High => prof.high.scene_ids.push(sc.id.clone()),
                    }
                }
            }
        }
    }

    prof.color_bank_names = autopilot_color_banks
        .iter()
        .map(|b| b.trim().to_string())
        .filter(|b| !b.is_empty())
        .collect();
    prof.color_scene_ids.clear();
    prof.color_scene_palettes.clear();
    prof.color_scene_mood_scores.clear();
    if !prof.color_bank_names.is_empty() {
        for sc in scenes {
            if let Some(bank) = sc.bank.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
                if prof.color_bank_names.iter().any(|cb| cb == bank) {
                    prof.color_scene_ids.push(sc.id.clone());
                    if let Some(pid) = extract_scene_palette_ref(sc, fx_library) {
                        prof.color_scene_palettes.insert(sc.id.clone(), pid);
                    }
                }
            }
        }
    }

    let has_any_tier_scenes = !prof.silence.scene_ids.is_empty()
        || !prof.low.scene_ids.is_empty()
        || !prof.medium.scene_ids.is_empty()
        || !prof.high.scene_ids.is_empty();

    if bank_energy_tiers.is_empty() && !has_any_tier_scenes {
        let usable_scenes: Vec<&crate::show::xml::SceneDef> = scenes
            .iter()
            .filter(|sc| !sc.block_refs.is_empty() || sc.timeline_ref.is_some())
            .collect();

        if !usable_scenes.is_empty() {
            // Tier 2: Auto-classify authored scenes into energy pools (and static color scenes if present)
            let mut fx_scored: Vec<(String, f32)> = Vec::new();
            let mut static_colors: Vec<String> = Vec::new();
            for sc in &usable_scenes {
                let (score, is_static_color, _) = classify_scene_intensity_and_kind(sc, fx_library);
                if is_static_color {
                    static_colors.push(sc.id.clone());
                    if let Some(pid) = extract_scene_palette_ref(sc, fx_library) {
                        prof.color_scene_palettes.insert(sc.id.clone(), pid);
                    }
                } else {
                    fx_scored.push((sc.id.clone(), score));
                }
            }
            if fx_scored.is_empty() {
                for id in &static_colors {
                    fx_scored.push((id.clone(), 0.25));
                }
            } else if prof.color_scene_ids.is_empty() && !static_colors.is_empty() {
                prof.color_scene_ids = static_colors;
            }

            for (id, score) in &fx_scored {
                let lower = scenes
                    .iter()
                    .find(|s| &s.id == id)
                    .map(|s| s.name.to_ascii_lowercase())
                    .unwrap_or_default();
                if *score < 0.20 || lower.contains("idle") || lower.contains("ambient") {
                    prof.silence.scene_ids.push(id.clone());
                } else if *score < 0.35 {
                    prof.low.scene_ids.push(id.clone());
                } else if *score < 0.70 {
                    prof.medium.scene_ids.push(id.clone());
                } else {
                    prof.high.scene_ids.push(id.clone());
                }
            }

            // Guarantee non-empty Low/Medium/High pools via nearest-tier borrowing
            let all_fx_ids: Vec<String> = fx_scored.iter().map(|(id, _)| id.clone()).collect();
            if prof.low.scene_ids.is_empty() {
                prof.low.scene_ids = if !prof.medium.scene_ids.is_empty() {
                    prof.medium.scene_ids.clone()
                } else {
                    all_fx_ids.clone()
                };
            }
            if prof.medium.scene_ids.is_empty() {
                prof.medium.scene_ids = if !prof.low.scene_ids.is_empty() {
                    prof.low.scene_ids.clone()
                } else if !prof.high.scene_ids.is_empty() {
                    prof.high.scene_ids.clone()
                } else {
                    all_fx_ids.clone()
                };
            }
            if prof.high.scene_ids.is_empty() {
                prof.high.scene_ids = if !prof.medium.scene_ids.is_empty() {
                    prof.medium.scene_ids.clone()
                } else {
                    all_fx_ids
                };
            }

            if prof.color_scene_ids.is_empty() && !color_palettes.is_empty() {
                let all_pals: Vec<String> = color_palettes.iter().map(|p| p.id.clone()).collect();
                if prof.low.palette_ids.is_empty() {
                    prof.low.palette_ids = all_pals.clone();
                }
                if prof.medium.palette_ids.is_empty() {
                    prof.medium.palette_ids = all_pals.clone();
                }
                if prof.high.palette_ids.is_empty() {
                    prof.high.palette_ids = all_pals;
                }
            }
        } else if cell_count > 0 {
            // Tier 3: Zero usable authored scenes -> built-in procedural rig archetypes
            prof.role_pools.clear();
            let has_any_role = fixture_roles.iter().any(|r| r.is_some());
            let has_generic = !has_any_role || fixture_roles.iter().any(|r| r.is_none());

            if has_any_role {
                let mut present_roles: std::collections::BTreeSet<FixtureRole> =
                    std::collections::BTreeSet::new();
                for r in fixture_roles.iter().flatten() {
                    present_roles.insert(*r);
                }
                for role in present_roles {
                    let pools =
                        default_procedural_role_pools(role, &mut prof.strobe_or_step_scene_ids);
                    prof.role_pools.insert(role, pools);
                }
            }

            if has_generic {
                prof.silence.scene_ids = vec!["__auto_idle_warm".into()];
                prof.low.scene_ids = vec!["__auto_low_drift".into(), "__auto_low_breathe".into()];
                prof.medium.scene_ids = vec![
                    "__auto_med_wave".into(),
                    "__auto_med_chase".into(),
                    "__auto_med_sweep".into(),
                ];
                prof.high.scene_ids = vec![
                    "__auto_high_chase".into(),
                    "__auto_high_radial".into(),
                    "__auto_high_pulse".into(),
                ];
                prof.strobe_or_step_scene_ids
                    .push("__auto_high_chase".into());
                prof.strobe_or_step_scene_ids
                    .push("__auto_high_pulse".into());
            } else {
                prof.silence.scene_ids.clear();
                prof.low.scene_ids.clear();
                prof.medium.scene_ids.clear();
                prof.high.scene_ids.clear();
            }

            let existing_pals: Vec<String> = color_palettes.iter().map(|p| p.id.clone()).collect();
            let (_, _, fallback_pals) =
                build_procedural_autopilot_assets(cell_count, &existing_pals);
            for pal in &fallback_pals {
                prof.palette_mood_scores
                    .insert(pal.id.clone(), score_palette_mood(pal));
            }
            let pal_ids: Vec<String> = if existing_pals.is_empty() {
                fallback_pals.into_iter().map(|p| p.id).collect()
            } else {
                existing_pals
            };
            if prof.silence.palette_ids.is_empty() {
                prof.silence.palette_ids = pal_ids.clone();
            }
            if prof.low.palette_ids.is_empty() {
                prof.low.palette_ids = pal_ids.clone();
            }
            if prof.medium.palette_ids.is_empty() {
                prof.medium.palette_ids = pal_ids.clone();
            }
            if prof.high.palette_ids.is_empty() {
                prof.high.palette_ids = pal_ids;
            }
        }
    }

    for cid in &prof.color_scene_ids {
        if let Some(pid) = prof.color_scene_palettes.get(cid) {
            if let Some(&score) = prof.palette_mood_scores.get(pid) {
                prof.color_scene_mood_scores.insert(cid.clone(), score);
            }
        }
    }

    prof
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutoPilotNextKind {
    Scene,
    PrevScene,
    Color,
    Both,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EnergyAutoPilotConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub tier_locked: bool,
    #[serde(default)]
    pub forced_tier: Option<EnergyTier>,
    #[serde(default = "default_true")]
    pub resume_if_paused: bool,
}

impl Default for EnergyAutoPilotConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            profile_id: None,
            tier_locked: false,
            forced_tier: None,
            resume_if_paused: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct EnergyAutoPilotStatus {
    pub enabled: bool,
    pub paused_by_manual: bool,
    pub active_profile_id: Option<String>,
    pub detected_tier: EnergyTier,
    pub effective_tier: EnergyTier,
    pub tier_locked: bool,
    pub forced_tier: Option<EnergyTier>,
    pub current_scene_id: Option<String>,
    #[serde(default)]
    pub current_color_scene_id: Option<String>,
    pub current_palette_id: Option<String>,
    #[serde(default)]
    pub color_paused_by_manual: bool,
    pub raw_energy: f32,
    pub normalized_energy: f32,
    pub onset_density: f32,
    pub agc_floor: f32,
    pub agc_ceiling: f32,
    #[serde(default)]
    pub pulse_regularity: f32,
    #[serde(default)]
    pub spectral_brightness: f32,
    #[serde(default)]
    pub sub_sustain: f32,
    pub beats_until_next_effect: Option<f32>,
    pub beats_until_next_color: Option<f32>,
    #[serde(default)]
    pub phrase_duration_beats: Option<f32>,
    #[serde(default)]
    pub upcoming_scene_ids: Vec<String>,
    #[serde(default)]
    pub active_role_scenes: BTreeMap<FixtureRole, String>,
    #[serde(default)]
    pub active_role_color_scenes: BTreeMap<FixtureRole, String>,
}

/// Deterministic xorshift64 shuffle bag ensuring fair playback with zero immediate repeats.
#[derive(Debug, Clone)]
pub(crate) struct ShuffleBag {
    remaining: Vec<String>,
    last_picked: Option<String>,
}

impl ShuffleBag {
    pub(crate) fn new() -> Self {
        Self {
            remaining: Vec::new(),
            last_picked: None,
        }
    }

    pub(crate) fn next_item(&mut self, pool: &[String], rng_state: &mut u64) -> Option<String> {
        if pool.is_empty() {
            self.remaining.clear();
            return None;
        }
        if pool.len() == 1 {
            let only = pool[0].clone();
            self.last_picked = Some(only.clone());
            self.remaining.clear();
            return Some(only);
        }

        // Remove any IDs that were deleted from the pool
        self.remaining.retain(|id| pool.contains(id));

        if self.remaining.is_empty() {
            self.remaining = pool.to_vec();
            fisher_yates_shuffle(&mut self.remaining, rng_state);
            // Prevent immediate repeat across reshuffle boundary
            if self.last_picked.as_deref() == self.remaining.last().map(String::as_str)
                && self.remaining.len() > 1
            {
                let last_idx = self.remaining.len() - 1;
                self.remaining.swap(0, last_idx);
            }
        }

        let picked = self.remaining.pop()?;
        self.last_picked = Some(picked.clone());
        Some(picked)
    }

    pub(crate) fn peek_upcoming(
        &self,
        pool: &[String],
        rng_state: u64,
        count: usize,
    ) -> Vec<String> {
        if pool.is_empty() || count == 0 {
            return Vec::new();
        }
        let mut sim_bag = self.clone();
        let mut sim_rng = rng_state;
        let max_items = count.min(pool.len().max(1));
        let mut out = Vec::with_capacity(max_items);
        for _ in 0..max_items {
            if let Some(id) = sim_bag.next_item(pool, &mut sim_rng) {
                if !out.contains(&id) {
                    out.push(id);
                }
            }
        }
        out
    }

    pub(crate) fn promote_item(&mut self, scene_id: &str) {
        self.remaining.retain(|id| id != scene_id);
        self.last_picked = Some(scene_id.to_string());
    }

    pub(crate) fn next_weighted_item(
        &mut self,
        pool: &[String],
        rng_state: &mut u64,
        score_fn: impl Fn(&str) -> f32,
    ) -> Option<String> {
        if pool.is_empty() {
            self.remaining.clear();
            return None;
        }
        if pool.len() == 1 {
            let only = pool[0].clone();
            self.last_picked = Some(only.clone());
            self.remaining.clear();
            return Some(only);
        }

        self.remaining.retain(|id| pool.contains(id));

        if self.remaining.is_empty() {
            self.remaining = pool.to_vec();
            fisher_yates_shuffle(&mut self.remaining, rng_state);
            if self.last_picked.as_deref() == self.remaining.last().map(String::as_str)
                && self.remaining.len() > 1
            {
                let last_idx = self.remaining.len() - 1;
                self.remaining.swap(0, last_idx);
            }
        }

        let mut total_w = 0.0f64;
        let mut weights = Vec::with_capacity(self.remaining.len());
        for id in &self.remaining {
            let no_repeat_pen =
                if self.remaining.len() > 1 && self.last_picked.as_deref() == Some(id.as_str()) {
                    0.0
                } else {
                    1.0
                };
            let w = (score_fn(id).max(0.02) as f64) * no_repeat_pen;
            total_w += w;
            weights.push(w);
        }

        let pick_idx = if total_w > 1e-9 {
            let u = ((next_u64(rng_state) >> 11) as f64) / ((1u64 << 53) as f64);
            let mut acc = 0.0f64;
            let target = u * total_w;
            let mut chosen = self.remaining.len() - 1;
            for (idx, &w) in weights.iter().enumerate() {
                acc += w;
                if acc >= target && w > 0.0 {
                    chosen = idx;
                    break;
                }
            }
            chosen
        } else {
            self.remaining.len() - 1
        };

        let picked = self.remaining.remove(pick_idx);
        self.last_picked = Some(picked.clone());
        Some(picked)
    }

    fn record_picked(&mut self, id: &str) {
        self.remaining.retain(|item| item != id);
        self.last_picked = Some(id.to_string());
    }
}

pub(crate) fn next_u64(state: &mut u64) -> u64 {
    let mut x = if *state == 0 {
        0x9E37_79B9_7F4A_7C15
    } else {
        *state
    };
    x ^= x << 13;
    x ^= x >> 7;
    x ^= x << 17;
    *state = x;
    x
}

pub(crate) fn fisher_yates_shuffle<T>(slice: &mut [T], rng_state: &mut u64) {
    for i in (1..slice.len()).rev() {
        let j = (next_u64(rng_state) as usize) % (i + 1);
        slice.swap(i, j);
    }
}

pub(crate) fn role_rotation_scale(role: FixtureRole) -> f64 {
    match role {
        FixtureRole::Wash => 2.0,
        FixtureRole::PixelBar => 1.0,
        FixtureRole::Blinder => 1.0,
        FixtureRole::Strobe => 0.5,
    }
}

pub(crate) fn palette_mood_weight_ex(
    tier: EnergyTier,
    mood: &PaletteMoodScore,
    beatless: bool,
    want_bright: f32,
    allow_alert: bool,
) -> f32 {
    if mood.is_alert_strobe && !allow_alert {
        return 0.02;
    }
    if beatless || tier <= EnergyTier::Low {
        (0.4 + 1.2 * mood.warmth + 0.4 * (1.0 - mood.contrast)).max(0.05)
    } else if tier == EnergyTier::High {
        (0.3 + 1.0 * mood.chroma + 0.8 * mood.contrast).max(0.05)
    } else {
        (0.5 + 0.5 * mood.chroma + 0.5 * (1.0 - (mood.warmth - (1.0 - want_bright)).abs()))
            .max(0.05)
    }
}

pub(crate) fn palette_mood_weight(tier: EnergyTier, score: &PaletteMoodScore) -> f32 {
    let allow_alert = tier == EnergyTier::High;
    let want_bright = match tier {
        EnergyTier::Silence => 0.1,
        EnergyTier::Low => 0.3,
        EnergyTier::Medium => 0.55,
        EnergyTier::High => 0.9,
    };
    palette_mood_weight_ex(tier, score, false, want_bright, allow_alert)
}

fn compute_next_switch_beat(switch_beat: f64, interval: f64) -> Option<f64> {
    if interval <= 0.0 {
        return None;
    }
    let raw = switch_beat + interval;
    if interval >= 8.0 {
        let min_target = switch_beat + (interval * 0.75).max(4.0);
        let rounded = (raw / 4.0).round() * 4.0;
        let snapped = if rounded >= min_target {
            rounded
        } else {
            (min_target / 4.0).ceil() * 4.0
        };
        Some(snapped)
    } else {
        Some(raw)
    }
}

#[cfg(test)]
fn rotation_boundary_crossed(beat_pos: f64, last_switch_beat: f64, interval: f64) -> bool {
    compute_next_switch_beat(last_switch_beat, interval).is_some_and(|next| beat_pos >= next)
}

#[derive(Debug, Clone, PartialEq)]
pub struct RoleLaneAction {
    pub role: FixtureRole,
    pub managed_bank: String,
    pub trigger_scene_id: Option<String>,
    pub release_managed_scene: bool,
    pub transition_fade_sec: Option<f32>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RoleColorLaneAction {
    pub role: FixtureRole,
    pub color_bank: String,
    pub trigger_color_scene_id: Option<String>,
    pub release_color_scene: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct AutoPilotDecision {
    pub trigger_scene_id: Option<String>,
    pub current_scene_id: Option<String>,
    pub release_managed_scene: bool,
    pub managed_bank: String,
    pub role_lane_actions: Vec<RoleLaneAction>,
    pub trigger_color_scene_id: Option<String>,
    pub release_color_scene: bool,
    pub color_bank: String,
    pub role_color_actions: Vec<RoleColorLaneAction>,
    pub release_manual_color_banks: Vec<String>,
    pub transition_fade_sec: Option<f32>,
    pub palette_override_changed: bool,
    pub active_palette_id: Option<String>,
    pub prev_palette_id: Option<String>,
    pub palette_fade_sec: f32,
    pub speed_multiplier: Option<f32>,
    pub speed_frozen: Option<bool>,
    pub kick_flash_enabled: Option<bool>,
    pub dimmer_ceiling: Option<f32>,
    pub restore_manual_modifiers: bool,
    pub noop: bool,
}

impl Default for AutoPilotDecision {
    fn default() -> Self {
        Self {
            trigger_scene_id: None,
            current_scene_id: None,
            release_managed_scene: false,
            managed_bank: DEFAULT_AUTOPILOT_BANK.to_string(),
            role_lane_actions: Vec::new(),
            trigger_color_scene_id: None,
            release_color_scene: false,
            color_bank: DEFAULT_AUTOPILOT_COLOR_BANK.to_string(),
            role_color_actions: Vec::new(),
            release_manual_color_banks: Vec::new(),
            transition_fade_sec: None,
            palette_override_changed: false,
            active_palette_id: None,
            prev_palette_id: None,
            palette_fade_sec: 0.8,
            speed_multiplier: None,
            speed_frozen: None,
            kick_flash_enabled: None,
            dimmer_ceiling: None,
            restore_manual_modifiers: false,
            noop: false,
        }
    }
}

/// Real-time Energy Auto-Pilot state machine: turns live audio metrics + an active
/// `EnergyProfileDef` into dual-layer FX + Color scene triggers, palette overrides, and modifiers.
#[derive(Debug, Clone)]
pub struct EnergyAutoPilotController {
    estimator: MusicEnergyEstimator,
    enabled: bool,
    paused_by_manual: bool,
    color_paused_by_manual: bool,
    active_profile_id: Option<String>,
    tier_locked: bool,
    forced_tier: Option<EnergyTier>,
    locked_tier: EnergyTier,
    effective_tier: EnergyTier,
    has_initialized_tier: bool,
    current_scene_id: Option<String>,
    scene_history: Vec<String>,
    current_color_scene_id: Option<String>,
    current_palette_id: Option<String>,
    last_effect_switch_beat: f64,
    last_color_switch_beat: f64,
    next_effect_switch_beat: Option<f64>,
    next_color_switch_beat: Option<f64>,
    last_beat_pos: f64,
    scene_bags: HashMap<EnergyTier, ShuffleBag>,
    palette_bags: HashMap<EnergyTier, ShuffleBag>,
    color_scene_bag: ShuffleBag,
    current_role_scenes: BTreeMap<FixtureRole, Option<String>>,
    role_scene_bags: HashMap<(FixtureRole, EnergyTier), ShuffleBag>,
    role_last_switch_beat: BTreeMap<FixtureRole, f64>,
    role_next_switch_beat: BTreeMap<FixtureRole, Option<f64>>,
    current_role_color_scenes: BTreeMap<FixtureRole, Option<String>>,
    role_color_bags: HashMap<FixtureRole, ShuffleBag>,
    rng_state: u64,
    saved_speed_multiplier: Option<f32>,
    saved_speed_frozen: Option<bool>,
    saved_kick_flash_enabled: Option<bool>,
    speed_override_active: bool,
    kick_flash_override_active: bool,
    kick_hit_count: u64,
    last_accent_beat_index: Option<i64>,
    gated_kick_pulse: f32,
    last_kick_filter_sec: Option<f64>,
    last_audio_tick_sec: Option<f64>,
    last_estimated_bpm: Option<f32>,
    auto_half_time_active: bool,
    auto_effect_step: u64,
    auto_color_step: u64,
}

impl Default for EnergyAutoPilotController {
    fn default() -> Self {
        Self::new(0x5A17_7A47_1164_7001)
    }
}

impl EnergyAutoPilotController {
    pub fn new(seed: u64) -> Self {
        Self {
            estimator: MusicEnergyEstimator::new(),
            enabled: false,
            paused_by_manual: false,
            color_paused_by_manual: false,
            active_profile_id: None,
            tier_locked: false,
            forced_tier: None,
            locked_tier: EnergyTier::Low,
            effective_tier: EnergyTier::Silence,
            has_initialized_tier: false,
            current_scene_id: None,
            scene_history: Vec::new(),
            current_color_scene_id: None,
            current_palette_id: None,
            last_effect_switch_beat: 0.0,
            last_color_switch_beat: 0.0,
            next_effect_switch_beat: None,
            next_color_switch_beat: None,
            last_beat_pos: 0.0,
            scene_bags: HashMap::new(),
            palette_bags: HashMap::new(),
            color_scene_bag: ShuffleBag::new(),
            current_role_scenes: BTreeMap::new(),
            role_scene_bags: HashMap::new(),
            role_last_switch_beat: BTreeMap::new(),
            role_next_switch_beat: BTreeMap::new(),
            current_role_color_scenes: BTreeMap::new(),
            role_color_bags: HashMap::new(),
            rng_state: if seed == 0 {
                0x5A17_7A47_1164_7001
            } else {
                seed
            },
            saved_speed_multiplier: None,
            saved_speed_frozen: None,
            saved_kick_flash_enabled: None,
            speed_override_active: false,
            kick_flash_override_active: false,
            kick_hit_count: 0,
            last_accent_beat_index: None,
            gated_kick_pulse: 0.0,
            last_kick_filter_sec: None,
            last_audio_tick_sec: None,
            last_estimated_bpm: None,
            auto_half_time_active: false,
            auto_effect_step: 0,
            auto_color_step: 0,
        }
    }

    /// Resets transient playback & shuffle state across project switches (`new_project` / `import_show_xml`).
    pub fn reset_for_new_show(&mut self) {
        self.estimator.reset();
        self.enabled = false;
        self.paused_by_manual = false;
        self.color_paused_by_manual = false;
        self.active_profile_id = None;
        self.tier_locked = false;
        self.forced_tier = None;
        self.locked_tier = EnergyTier::Low;
        self.effective_tier = EnergyTier::Silence;
        self.has_initialized_tier = false;
        self.current_scene_id = None;
        self.current_color_scene_id = None;
        self.current_palette_id = None;
        self.last_effect_switch_beat = 0.0;
        self.last_color_switch_beat = 0.0;
        self.next_effect_switch_beat = None;
        self.next_color_switch_beat = None;
        self.last_beat_pos = 0.0;
        self.scene_bags.clear();
        self.palette_bags.clear();
        self.color_scene_bag = ShuffleBag::new();
        self.current_role_scenes.clear();
        self.role_scene_bags.clear();
        self.role_last_switch_beat.clear();
        self.role_next_switch_beat.clear();
        self.current_role_color_scenes.clear();
        self.role_color_bags.clear();
        self.saved_speed_multiplier = None;
        self.saved_speed_frozen = None;
        self.saved_kick_flash_enabled = None;
        self.speed_override_active = false;
        self.kick_flash_override_active = false;
        self.kick_hit_count = 0;
        self.last_accent_beat_index = None;
        self.gated_kick_pulse = 0.0;
        self.last_kick_filter_sec = None;
        self.last_audio_tick_sec = None;
        self.last_estimated_bpm = None;
        self.auto_half_time_active = false;
        self.auto_effect_step = 0;
        self.auto_color_step = 0;
    }

    pub fn effective_tier(&self) -> EnergyTier {
        self.effective_tier
    }

    /// Signed musical texture axis from the rolling 16s style estimator:
    /// positive = steady driving 4/4; negative = syncopated / sustained 808 sub groove.
    fn style_axis(&self) -> f32 {
        let r = self.estimator.last_reading();
        (r.pulse_regularity - r.sub_sustain * 0.75).clamp(-1.0, 1.0)
    }

    fn effective_fade_scale(&self, profile: &EnergyProfileDef) -> f32 {
        let adapt = profile.style_adaptation.clamp(0.0, 1.0);
        (1.0 - self.style_axis() * 0.40 * adapt).clamp(0.55, 1.55)
    }

    fn effective_rotate_beats(&self, base_beats: f32, profile: &EnergyProfileDef) -> f64 {
        if base_beats <= 0.0 {
            return 0.0;
        }
        let adapt = profile.style_adaptation.clamp(0.0, 1.0);
        let scale = (1.0 - self.style_axis() * 0.25 * adapt).clamp(0.75, 1.35);
        (base_beats * scale).max(1.0) as f64
    }

    fn resolved_effect_rotate_beats(&self, tier: EnergyTier, profile: &EnergyProfileDef) -> f64 {
        let rule = profile.rule_for(tier);
        if rule.effect_rotate_auto {
            let reading = self.estimator.last_reading();
            let bpm = self.last_estimated_bpm.unwrap_or(profile.fallback_bpm);
            let seed = self
                .rng_state
                .wrapping_add(self.auto_effect_step.wrapping_mul(0x9E37_79B9_7F4A_7C15))
                ^ ((tier as u64) << 56);
            resolve_auto_rotate_beats(
                tier,
                bpm,
                self.style_axis(),
                reading.onset_density,
                false,
                seed,
            )
        } else {
            self.effective_rotate_beats(rule.effect_rotate_beats, profile)
        }
    }

    fn resolved_color_rotate_beats(&self, tier: EnergyTier, profile: &EnergyProfileDef) -> f64 {
        let rule = profile.rule_for(tier);
        if rule.color_rotate_auto {
            let reading = self.estimator.last_reading();
            let bpm = self.last_estimated_bpm.unwrap_or(profile.fallback_bpm);
            let seed = self
                .rng_state
                .wrapping_add(self.auto_color_step.wrapping_mul(0xBF58_476D_1CE4_E5B9))
                ^ ((tier as u64) << 56)
                ^ 0xC010_C010_C010_C010;
            resolve_auto_rotate_beats(
                tier,
                bpm,
                self.style_axis(),
                reading.onset_density,
                true,
                seed,
            )
        } else {
            self.effective_rotate_beats(rule.color_rotate_beats, profile)
        }
    }

    fn use_snare_for_accents(&self, style_adaptation: f32) -> bool {
        if style_adaptation.clamp(0.0, 1.0) < 0.25 {
            return false;
        }
        let r = self.estimator.last_reading();
        r.sub_sustain > 0.45 && r.pulse_regularity < 0.45
    }

    /// Gates incoming kick flash pulses by `divider` (1 = every kick, 4 = once per bar, 8 = every 2 bars)
    /// so High-energy kick flashes act as musical accents rather than constant strobing.
    pub fn filter_kick_pulse(
        &mut self,
        metrics: LiveAudioMetrics,
        now_sec: f64,
        divider: u8,
    ) -> f32 {
        self.filter_accent_pulse(metrics, now_sec, divider, 0.0)
    }

    /// Style-adaptive accent flash gate: uses gated kicks on steady 4/4 beats and shifts to
    /// snare backbeat accents on syncopated, sustained-sub grooves when `style_adaptation >= 0.25`.
    pub fn filter_accent_pulse(
        &mut self,
        metrics: LiveAudioMetrics,
        now_sec: f64,
        divider: u8,
        style_adaptation: f32,
    ) -> f32 {
        self.filter_accent_pulse_ex(metrics, now_sec, divider, style_adaptation, 0.35)
    }

    /// Style- and `reaction_speed`-adaptive accent flash gate: uses gated kicks on steady 4/4 beats,
    /// shifts to snare backbeat accents on syncopated/sub-heavy grooves when `style_adaptation >= 0.25`,
    /// and scales visual decay smoothness from user `reaction_speed` + detected tempo/feel.
    pub fn filter_accent_pulse_ex(
        &mut self,
        metrics: LiveAudioMetrics,
        now_sec: f64,
        divider: u8,
        style_adaptation: f32,
        reaction_speed: f32,
    ) -> f32 {
        let use_snare = self.use_snare_for_accents(style_adaptation);
        let raw_div = divider.clamp(1, 32) as u64;
        let div = if use_snare {
            (raw_div / 2).max(1)
        } else {
            raw_div
        };
        if div <= 1 {
            self.gated_kick_pulse = if use_snare {
                metrics.snare_pulse.clamp(0.0, 1.0)
            } else {
                metrics.kick_pulse.clamp(0.0, 1.0)
            };
            self.last_kick_filter_sec = Some(now_sec);
            return self.gated_kick_pulse;
        }
        let dt = self
            .last_kick_filter_sec
            .map(|prev| (now_sec - prev).clamp(0.0, 0.5))
            .unwrap_or(0.02);
        self.last_kick_filter_sec = Some(now_sec);

        let speed = reaction_speed.clamp(0.05, 1.0);
        let base_decay = 3.2 + speed * 8.8; // 3.64/s (slow glow) .. 12.0/s (snappy)
        let reading = self.estimator.last_reading();
        let tempo_factor = self
            .last_estimated_bpm
            .map(|bpm| ((bpm - 95.0) / 80.0).clamp(-0.15, 0.30))
            .unwrap_or(0.0);
        let style_scale = 1.0
            + style_adaptation.clamp(0.0, 1.0)
                * (0.30 * reading.pulse_regularity - 0.35 * reading.beatless_factor + tempo_factor);
        let snare_factor = if use_snare { 0.85 } else { 1.0 };
        let decay_rate =
            ((base_decay as f64) * (style_scale as f64) * snare_factor).clamp(2.2, 15.0);

        let decay = (-dt * decay_rate).exp() as f32;
        self.gated_kick_pulse = (self.gated_kick_pulse * decay).clamp(0.0, 1.0);
        let trigger = if use_snare {
            metrics.snare_triggered
        } else {
            metrics.kick_triggered
        };
        if trigger {
            if self.kick_hit_count % div == 0 {
                self.gated_kick_pulse = 1.0;
            }
            self.kick_hit_count = self.kick_hit_count.saturating_add(1);
        }
        self.gated_kick_pulse
    }

    /// Beat-grid-aligned accent flash gate: when tempo is locked, fires cleanly on Beat 1
    /// (`beat_index % divider == 0`, e.g., every bar for `divider = 4`) while staying silent during
    /// breakdowns and immune to drum fills/double-kicks. Anticipates early kicks landing right
    /// before Beat 1 (`phase >= 0.85`) without double-firing. Falls back to transient counting
    /// when tempo is unlocked.
    #[allow(clippy::too_many_arguments)]
    pub fn filter_accent_pulse_beat_synced(
        &mut self,
        metrics: LiveAudioMetrics,
        now_sec: f64,
        beat_index: Option<i64>,
        beat_phase: Option<f64>,
        beat_locked: bool,
        divider: u8,
        style_adaptation: f32,
        reaction_speed: f32,
    ) -> f32 {
        let (Some(b_idx), Some(phase_raw)) = (beat_index, beat_phase) else {
            return self.filter_accent_pulse_ex(
                metrics,
                now_sec,
                divider,
                style_adaptation,
                reaction_speed,
            );
        };
        if !beat_locked {
            self.last_accent_beat_index = None;
            return self.filter_accent_pulse_ex(
                metrics,
                now_sec,
                divider,
                style_adaptation,
                reaction_speed,
            );
        }

        let dt = self
            .last_kick_filter_sec
            .map(|prev| (now_sec - prev).clamp(0.0, 0.5))
            .unwrap_or(0.02);
        self.last_kick_filter_sec = Some(now_sec);

        let speed = reaction_speed.clamp(0.05, 1.0);
        let base_decay = 3.2 + speed * 8.8;
        let reading = self.estimator.last_reading();
        let tempo_factor = self
            .last_estimated_bpm
            .map(|bpm| ((bpm - 95.0) / 80.0).clamp(-0.15, 0.30))
            .unwrap_or(0.0);
        let style_scale = 1.0
            + style_adaptation.clamp(0.0, 1.0)
                * (0.30 * reading.pulse_regularity - 0.35 * reading.beatless_factor + tempo_factor);
        let decay_rate = ((base_decay as f64) * (style_scale as f64)).clamp(2.2, 15.0);
        let decay = (-dt * decay_rate).exp() as f32;
        self.gated_kick_pulse = (self.gated_kick_pulse * decay).clamp(0.0, 1.0);

        let has_musical_energy = metrics.rms_level >= 0.04 && reading.beatless_factor < 0.55;
        if !has_musical_energy {
            return self.gated_kick_pulse;
        }

        let div_i64 = divider.clamp(1, 32) as i64;
        let phase = phase_raw.rem_euclid(1.0);

        // 1. Anticipate a physical kick landing up to 15% early right before the target Beat 1
        let next_idx = b_idx + 1;
        if next_idx.rem_euclid(div_i64) == 0
            && phase >= 0.85
            && metrics.kick_triggered
            && self.last_accent_beat_index != Some(next_idx)
        {
            self.gated_kick_pulse = 1.0;
            self.last_accent_beat_index = Some(next_idx);
            return self.gated_kick_pulse;
        }

        // 2. Fire cleanly on the target beat grid boundary (Beat 1 for divider=4)
        if b_idx.rem_euclid(div_i64) == 0
            && phase < 0.35
            && self.last_accent_beat_index != Some(b_idx)
        {
            self.gated_kick_pulse = 1.0;
            self.last_accent_beat_index = Some(b_idx);
        }

        self.gated_kick_pulse
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled
    }

    pub fn is_paused_by_manual(&self) -> bool {
        self.paused_by_manual
    }

    pub fn active_profile_id(&self) -> Option<&str> {
        self.active_profile_id.as_deref()
    }

    pub fn current_scene_id(&self) -> Option<&str> {
        self.current_scene_id.as_deref()
    }

    pub fn current_palette_id(&self) -> Option<&str> {
        self.current_palette_id.as_deref()
    }

    pub fn saved_manual_modifiers(&self) -> (Option<f32>, Option<bool>) {
        (self.saved_speed_multiplier, self.saved_kick_flash_enabled)
    }

    pub fn notify_manual_speed_multiplier(&mut self, multiplier: f32) {
        if self.enabled && multiplier.is_finite() {
            let clamped = multiplier.clamp(0.0, 8.0);
            self.saved_speed_multiplier = Some(clamped);
            if clamped > 0.0 {
                self.saved_speed_frozen = Some(false);
            }
            self.speed_override_active = false;
        }
    }

    pub fn notify_manual_speed_frozen(&mut self, frozen: bool) {
        if self.enabled {
            self.saved_speed_frozen = Some(frozen);
            self.speed_override_active = false;
        }
    }

    pub fn notify_manual_kick_flash(&mut self, enabled: bool) {
        if self.enabled {
            self.saved_kick_flash_enabled = Some(enabled);
        }
    }

    pub fn has_explicit_kick_flash_override(&self, profile: Option<&EnergyProfileDef>) -> bool {
        if !self.enabled || self.paused_by_manual {
            return false;
        }
        self.kick_flash_override_active
            || self.estimator.last_reading().beatless_factor >= 0.55
            || profile.is_some_and(|p| p.rule_for(self.effective_tier).kick_flash_enabled.is_some())
    }

    /// Yields Auto-Pilot cleanly when the operator triggers Stop All Active Scenes so UI status
    /// agrees with the cleared runtime stage.
    pub fn pause_by_release_all(&mut self) -> bool {
        if !self.enabled {
            return false;
        }
        self.paused_by_manual = true;
        self.color_paused_by_manual = false;
        self.current_scene_id = None;
        self.current_color_scene_id = None;
        self.current_palette_id = None;
        self.next_effect_switch_beat = None;
        self.next_color_switch_beat = None;
        self.current_role_scenes.clear();
        self.role_next_switch_beat.clear();
        self.current_role_color_scenes.clear();
        true
    }

    fn role_rotation_scale(role: FixtureRole) -> f64 {
        role_rotation_scale(role)
    }

    fn drain_role_release_actions(&mut self, fade_sec: Option<f32>) -> Vec<RoleLaneAction> {
        let mut actions = Vec::new();
        for role in FixtureRole::ALL {
            if self.current_role_scenes.remove(&role).flatten().is_some() {
                actions.push(RoleLaneAction {
                    role,
                    managed_bank: role.autopilot_bank_name().to_string(),
                    trigger_scene_id: None,
                    release_managed_scene: true,
                    transition_fade_sec: fade_sec,
                });
            }
        }
        self.role_next_switch_beat.clear();
        actions
    }

    fn drain_role_color_release_actions(&mut self) -> Vec<RoleColorLaneAction> {
        let mut actions = Vec::new();
        for role in FixtureRole::ALL {
            if self
                .current_role_color_scenes
                .remove(&role)
                .flatten()
                .is_some()
            {
                actions.push(RoleColorLaneAction {
                    role,
                    color_bank: role.autopilot_color_bank_name().to_string(),
                    trigger_color_scene_id: None,
                    release_color_scene: true,
                });
            }
        }
        actions
    }

    pub fn status(&self, profile: Option<&EnergyProfileDef>) -> EnergyAutoPilotStatus {
        self.status_at(profile, self.last_beat_pos)
    }

    pub fn status_at(
        &self,
        profile: Option<&EnergyProfileDef>,
        now_beat_pos: f64,
    ) -> EnergyAutoPilotStatus {
        let reading = self.estimator.last_reading();
        let ref_beat = now_beat_pos.max(self.last_beat_pos);
        let (beats_eff, beats_col) = if self.enabled && !self.paused_by_manual {
            if let Some(p) = profile {
                let rule = p.rule_for(self.effective_tier);
                let eff_interval = self.resolved_effect_rotate_beats(self.effective_tier, p);
                let eff = if eff_interval > 0.0 {
                    let next_target = self
                        .next_effect_switch_beat
                        .or_else(|| {
                            self.role_next_switch_beat
                                .values()
                                .filter_map(|&v| v)
                                .min_by(|a, b| a.total_cmp(b))
                        })
                        .or_else(|| {
                            compute_next_switch_beat(self.last_effect_switch_beat, eff_interval)
                        });
                    next_target.map(|target| (target - ref_beat).max(0.0) as f32)
                } else {
                    None
                };
                let has_color_pool = !p.color_scene_ids.is_empty()
                    || !p.role_color_scene_ids.is_empty()
                    || !rule.palette_ids.is_empty();
                let col_interval = self.resolved_color_rotate_beats(self.effective_tier, p);
                let col = if col_interval > 0.0
                    && !rule.keep_baked_scene_colors
                    && !self.color_paused_by_manual
                    && has_color_pool
                {
                    self.next_color_switch_beat
                        .or_else(|| {
                            compute_next_switch_beat(self.last_color_switch_beat, col_interval)
                        })
                        .map(|target| (target - ref_beat).max(0.0) as f32)
                } else {
                    None
                };
                (eff, col)
            } else {
                (None, None)
            }
        } else {
            (None, None)
        };

        EnergyAutoPilotStatus {
            enabled: self.enabled,
            paused_by_manual: self.paused_by_manual,
            active_profile_id: self.active_profile_id.clone(),
            detected_tier: reading.tier,
            effective_tier: self.effective_tier,
            tier_locked: self.tier_locked,
            forced_tier: self.forced_tier,
            current_scene_id: self.current_scene_id.clone(),
            current_color_scene_id: self.current_color_scene_id.clone(),
            current_palette_id: self.current_palette_id.clone(),
            color_paused_by_manual: self.color_paused_by_manual,
            raw_energy: reading.raw_energy,
            normalized_energy: reading.normalized_energy,
            onset_density: reading.onset_density,
            agc_floor: reading.agc_floor,
            agc_ceiling: reading.agc_ceiling,
            pulse_regularity: reading.pulse_regularity,
            spectral_brightness: reading.spectral_brightness,
            sub_sustain: reading.sub_sustain,
            beats_until_next_effect: beats_eff,
            beats_until_next_color: beats_col,
            phrase_duration_beats: profile.and_then(|p| {
                let iv = self.resolved_effect_rotate_beats(self.effective_tier, p);
                if iv > 0.0 {
                    Some(iv as f32)
                } else {
                    None
                }
            }),
            upcoming_scene_ids: profile
                .map(|p| {
                    let rule = p.rule_for(self.effective_tier);
                    let mut pool = rule.scene_ids.clone();
                    if pool.is_empty() {
                        for role_pools in p.role_pools.values() {
                            for sid in role_pools.for_tier(self.effective_tier) {
                                if !pool.contains(sid) {
                                    pool.push(sid.clone());
                                }
                            }
                        }
                    }
                    let bag = self
                        .scene_bags
                        .get(&self.effective_tier)
                        .cloned()
                        .unwrap_or_else(ShuffleBag::new);
                    bag.peek_upcoming(&pool, self.rng_state, 5)
                })
                .unwrap_or_default(),
            active_role_scenes: self
                .current_role_scenes
                .iter()
                .filter_map(|(&role, opt)| opt.as_ref().map(|sid| (role, sid.clone())))
                .collect(),
            active_role_color_scenes: self
                .current_role_color_scenes
                .iter()
                .filter_map(|(&role, opt)| opt.as_ref().map(|sid| (role, sid.clone())))
                .collect(),
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn configure(
        &mut self,
        cfg: EnergyAutoPilotConfig,
        current_speed_multiplier: f32,
        current_kick_flash_enabled: bool,
        profile: Option<&EnergyProfileDef>,
        valid_scene_ids: &[String],
        valid_palette_ids: &[String],
        beat_pos: f64,
    ) -> AutoPilotDecision {
        self.configure_with_frozen(
            cfg,
            current_speed_multiplier,
            false,
            current_kick_flash_enabled,
            profile,
            valid_scene_ids,
            valid_palette_ids,
            beat_pos,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn configure_with_frozen(
        &mut self,
        cfg: EnergyAutoPilotConfig,
        current_speed_multiplier: f32,
        current_speed_frozen: bool,
        current_kick_flash_enabled: bool,
        profile: Option<&EnergyProfileDef>,
        valid_scene_ids: &[String],
        valid_palette_ids: &[String],
        beat_pos: f64,
    ) -> AutoPilotDecision {
        let was_enabled = self.enabled;
        let prev_profile = self.active_profile_id.clone();
        let prev_forced = self.forced_tier;
        let was_paused_fx = self.paused_by_manual;
        let was_paused_color = self.color_paused_by_manual;

        self.enabled = cfg.enabled;
        self.active_profile_id = cfg
            .profile_id
            .filter(|id| !id.trim().is_empty())
            .or_else(|| profile.map(|p| p.id.clone()));

        if cfg.tier_locked && !self.tier_locked {
            self.locked_tier = self.effective_tier;
        }
        self.tier_locked = cfg.tier_locked;
        self.forced_tier = cfg.forced_tier;
        if cfg.resume_if_paused {
            self.paused_by_manual = false;
            self.color_paused_by_manual = false;
        }

        if !self.enabled {
            let role_releases = if was_enabled {
                self.drain_role_release_actions(None)
            } else {
                self.current_role_scenes.clear();
                self.role_next_switch_beat.clear();
                Vec::new()
            };
            let role_color_releases = if was_enabled {
                self.drain_role_color_release_actions()
            } else {
                self.current_role_color_scenes.clear();
                Vec::new()
            };
            let mut dec = AutoPilotDecision {
                release_managed_scene: was_enabled && self.current_scene_id.is_some(),
                managed_bank: profile
                    .map(|p| p.effective_bank().to_string())
                    .unwrap_or_else(|| DEFAULT_AUTOPILOT_BANK.to_string()),
                role_lane_actions: role_releases,
                release_color_scene: was_enabled && self.current_color_scene_id.is_some(),
                color_bank: DEFAULT_AUTOPILOT_COLOR_BANK.to_string(),
                role_color_actions: role_color_releases,
                palette_override_changed: self.current_palette_id.is_some(),
                active_palette_id: None,
                prev_palette_id: self.current_palette_id.take(),
                restore_manual_modifiers: was_enabled,
                speed_multiplier: self.saved_speed_multiplier.take(),
                speed_frozen: self.saved_speed_frozen.take(),
                kick_flash_enabled: self.saved_kick_flash_enabled.take(),
                dimmer_ceiling: None,
                noop: !was_enabled,
                ..Default::default()
            };
            self.current_scene_id = None;
            self.current_color_scene_id = None;
            self.next_effect_switch_beat = None;
            self.next_color_switch_beat = None;
            self.has_initialized_tier = false;
            self.paused_by_manual = false;
            self.color_paused_by_manual = false;
            self.speed_override_active = false;
            self.kick_flash_override_active = false;
            self.auto_half_time_active = false;
            dec.palette_fade_sec = profile.map(|p| p.palette_fade_sec).unwrap_or(0.8);
            return dec;
        }

        if !was_enabled {
            self.saved_speed_multiplier = Some(current_speed_multiplier);
            self.saved_speed_frozen = Some(current_speed_frozen);
            self.saved_kick_flash_enabled = Some(current_kick_flash_enabled);
            self.speed_override_active = false;
            self.kick_flash_override_active = false;
            self.has_initialized_tier = false;
        }

        let profile_changed = prev_profile != self.active_profile_id;
        let forced_changed = prev_forced != self.forced_tier;
        let resumed_fx = was_paused_fx && cfg.resume_if_paused;
        let resumed_color = was_paused_color && cfg.resume_if_paused;
        if let Some(p) = profile {
            if !was_enabled || profile_changed || forced_changed || resumed_fx || resumed_color {
                let target_tier = self.resolve_effective_tier(self.estimator.current_tier());
                let pick_scene = !was_enabled || profile_changed || forced_changed || resumed_fx;
                let pick_color = !was_enabled
                    || profile_changed
                    || forced_changed
                    || resumed_fx
                    || resumed_color;
                let mut dec = self.apply_tier_transition(
                    p,
                    target_tier,
                    valid_scene_ids,
                    valid_palette_ids,
                    beat_pos,
                    pick_scene,
                    pick_color,
                );
                if resumed_color {
                    dec.release_manual_color_banks = p.color_bank_names.clone();
                }
                return dec;
            }
        }
        AutoPilotDecision {
            noop: true,
            ..Default::default()
        }
    }

    /// Yields FX control when the operator manually triggers a scene in the managed FX bank.
    pub fn notify_manual_scene_trigger(
        &mut self,
        scene_bank: Option<&str>,
        profile: Option<&EnergyProfileDef>,
    ) -> bool {
        if !self.enabled || self.paused_by_manual {
            return false;
        }
        let target_bank = profile
            .map(|p| p.effective_bank())
            .unwrap_or(DEFAULT_AUTOPILOT_BANK);
        let norm_bank = scene_bank.map(str::trim).unwrap_or("");
        if norm_bank == target_bank {
            self.paused_by_manual = true;
            return true;
        }
        false
    }

    /// Dual-layer manual trigger hook:
    /// - Triggering in the managed FX bank pauses FX Auto-Pilot.
    /// - Triggering in a Studio `Color` bank keeps FX running automatically, yields only the
    ///   Color layer (`__autopilot_color__`), and crossfades active 2D shaders to that Color scene's palette.
    pub fn notify_manual_scene_trigger_ex(
        &mut self,
        scene_id: &str,
        scene_bank: Option<&str>,
        profile: Option<&EnergyProfileDef>,
    ) -> Option<AutoPilotDecision> {
        if !self.enabled || self.paused_by_manual {
            return None;
        }
        let norm_bank = scene_bank.map(str::trim).unwrap_or("");
        let target_bank = profile
            .map(|p| p.effective_bank())
            .unwrap_or(DEFAULT_AUTOPILOT_BANK);
        if norm_bank == target_bank {
            self.paused_by_manual = true;
            self.color_paused_by_manual = false;
            self.current_scene_id = None;
            self.current_color_scene_id = None;
            self.next_effect_switch_beat = None;
            self.next_color_switch_beat = None;
            let role_releases = self.drain_role_release_actions(None);
            let role_color_releases = self.drain_role_color_release_actions();
            let prev_palette = self.current_palette_id.take();
            let fade_sec = profile.map(|p| p.palette_fade_sec).unwrap_or(0.8);
            let restore_speed = self.speed_override_active;
            let restore_kick = self.kick_flash_override_active;
            self.speed_override_active = false;
            self.kick_flash_override_active = false;
            return Some(AutoPilotDecision {
                managed_bank: target_bank.to_string(),
                role_lane_actions: role_releases,
                release_color_scene: true,
                color_bank: DEFAULT_AUTOPILOT_COLOR_BANK.to_string(),
                role_color_actions: role_color_releases,
                palette_override_changed: true,
                active_palette_id: None,
                prev_palette_id: prev_palette,
                palette_fade_sec: fade_sec,
                speed_multiplier: if restore_speed {
                    self.saved_speed_multiplier.take()
                } else {
                    None
                },
                speed_frozen: if restore_speed {
                    self.saved_speed_frozen.take()
                } else {
                    None
                },
                kick_flash_enabled: if restore_kick {
                    self.saved_kick_flash_enabled.take()
                } else {
                    None
                },
                dimmer_ceiling: None,
                restore_manual_modifiers: true,
                ..Default::default()
            });
        }
        let p = profile?;
        if !norm_bank.is_empty() && p.color_bank_names.iter().any(|b| b == norm_bank) {
            self.color_paused_by_manual = true;
            self.next_color_switch_beat = None;
            let matched_role = p
                .role_color_scene_ids
                .iter()
                .find_map(|(&r, ids)| ids.iter().any(|id| id == scene_id).then_some(r));
            let role_color_releases = if let Some(r) = matched_role {
                self.current_role_color_scenes
                    .insert(r, Some(scene_id.to_string()));
                vec![RoleColorLaneAction {
                    role: r,
                    color_bank: r.autopilot_color_bank_name().to_string(),
                    trigger_color_scene_id: None,
                    release_color_scene: true,
                }]
            } else {
                self.current_color_scene_id = Some(scene_id.to_string());
                self.drain_role_color_release_actions()
            };
            let prev_palette = self.current_palette_id.clone();
            let linked_pal = p.color_scene_palettes.get(scene_id).cloned();
            self.current_palette_id = linked_pal.clone();
            let rule = p.rule_for(self.effective_tier);
            let fade_scale = self.effective_fade_scale(p);
            return Some(AutoPilotDecision {
                managed_bank: p.effective_bank().to_string(),
                release_color_scene: matched_role.is_none(),
                color_bank: DEFAULT_AUTOPILOT_COLOR_BANK.to_string(),
                role_color_actions: role_color_releases,
                palette_override_changed: true,
                prev_palette_id: prev_palette,
                active_palette_id: if rule.keep_baked_scene_colors {
                    None
                } else {
                    linked_pal
                },
                palette_fade_sec: (p.palette_fade_sec * fade_scale).clamp(0.0, 10.0),
                dimmer_ceiling: rule.dimmer_ceiling.map(|v| v.clamp(0.0, 1.0)),
                ..Default::default()
            });
        }
        None
    }

    /// Immediately selects the next (or previous) Effect Scene and/or Color Scene in the active tier.
    pub fn trigger_next(
        &mut self,
        kind: AutoPilotNextKind,
        profile: &EnergyProfileDef,
        valid_scene_ids: &[String],
        valid_palette_ids: &[String],
        beat_pos: f64,
    ) -> AutoPilotDecision {
        if !self.enabled {
            return AutoPilotDecision {
                noop: true,
                ..Default::default()
            };
        }
        if kind == AutoPilotNextKind::PrevScene {
            while let Some(prev_id) = self.scene_history.pop() {
                if valid_scene_ids.contains(&prev_id)
                    && self.current_scene_id.as_deref() != Some(prev_id.as_str())
                {
                    return self.promote_scene_inner(&prev_id, profile, beat_pos, false);
                }
            }
            return self.trigger_next(
                AutoPilotNextKind::Scene,
                profile,
                valid_scene_ids,
                valid_palette_ids,
                beat_pos,
            );
        }
        self.paused_by_manual = false;
        let pick_scene = matches!(kind, AutoPilotNextKind::Scene | AutoPilotNextKind::Both);
        let pick_color = matches!(kind, AutoPilotNextKind::Color | AutoPilotNextKind::Both);
        let resuming_color = pick_color && self.color_paused_by_manual;
        if pick_color {
            self.color_paused_by_manual = false;
        }
        let tier = self.resolve_effective_tier(self.estimator.current_tier());
        let mut dec = self.apply_tier_transition(
            profile,
            tier,
            valid_scene_ids,
            valid_palette_ids,
            beat_pos,
            pick_scene,
            pick_color,
        );
        if resuming_color {
            dec.release_manual_color_banks = profile.color_bank_names.clone();
        }
        dec
    }

    /// Promotes a specific queued scene to play immediately in the active Auto-Pilot lane.
    pub fn promote_scene(
        &mut self,
        scene_id: &str,
        profile: &EnergyProfileDef,
        valid_scene_ids: &[String],
        beat_pos: f64,
    ) -> Result<AutoPilotDecision, String> {
        if !valid_scene_ids.iter().any(|id| id == scene_id) {
            return Err(format!("Scene '{scene_id}' not found in show"));
        }
        Ok(self.promote_scene_inner(scene_id, profile, beat_pos, true))
    }

    fn promote_scene_inner(
        &mut self,
        scene_id: &str,
        profile: &EnergyProfileDef,
        beat_pos: f64,
        record_history: bool,
    ) -> AutoPilotDecision {
        self.paused_by_manual = false;
        self.last_beat_pos = beat_pos;
        let tier = self.resolve_effective_tier(self.estimator.current_tier());
        self.effective_tier = tier;
        self.has_initialized_tier = true;
        if record_history {
            if let Some(prev) = self.current_scene_id.clone() {
                if prev != scene_id {
                    self.scene_history.push(prev);
                    if self.scene_history.len() > 16 {
                        self.scene_history.remove(0);
                    }
                }
            }
        }
        let bag = self.scene_bags.entry(tier).or_insert_with(ShuffleBag::new);
        bag.promote_item(scene_id);
        let eff_interval = self.resolved_effect_rotate_beats(tier, profile);
        self.current_scene_id = Some(scene_id.to_string());
        self.last_effect_switch_beat = beat_pos;
        self.next_effect_switch_beat = compute_next_switch_beat(beat_pos, eff_interval);
        let rule = profile.rule_for(tier);
        AutoPilotDecision {
            managed_bank: profile.effective_bank().to_string(),
            trigger_scene_id: Some(scene_id.to_string()),
            current_scene_id: Some(scene_id.to_string()),
            transition_fade_sec: rule.transition_fade_sec,
            palette_fade_sec: profile.palette_fade_sec,
            dimmer_ceiling: rule.dimmer_ceiling.map(|v| v.clamp(0.0, 1.0)),
            ..Default::default()
        }
    }

    /// Processes a new live audio frame, updates the energy estimator, and returns any automated
    /// scene/palette/modifier decision for the 44 Hz runtime.
    pub fn process_audio_tick(
        &mut self,
        metrics: LiveAudioMetrics,
        now_sec: f64,
        beat_pos: f64,
        profile: Option<&EnergyProfileDef>,
        valid_scene_ids: &[String],
        valid_palette_ids: &[String],
    ) -> (EnergyReading, Option<AutoPilotDecision>) {
        let est_cfg = profile
            .map(EnergyProfileDef::estimator_config)
            .unwrap_or_default();
        let mid_band = if metrics.mid_energy > 0.0 {
            metrics.mid_energy
        } else {
            metrics.rms_level
        };
        let tempo_conf = if metrics.tempo_confidence > 0.0 || metrics.estimated_bpm.is_some() {
            metrics
                .tempo_confidence
                .max(if metrics.estimated_bpm.is_some() {
                    0.5
                } else {
                    0.0
                })
        } else {
            0.0
        };
        let reading = self.estimator.update_with_context(
            metrics.rms_level,
            metrics.bass_energy,
            mid_band,
            metrics.high_energy,
            metrics.kick_triggered,
            metrics.snare_triggered,
            tempo_conf,
            now_sec,
            est_cfg,
        );
        self.last_audio_tick_sec = Some(now_sec);
        let beat_pos = if self.enabled && self.has_initialized_tier {
            beat_pos.max(self.last_beat_pos)
        } else {
            beat_pos
        };
        self.last_beat_pos = beat_pos;
        if metrics.estimated_bpm.is_some() {
            self.last_estimated_bpm = metrics.estimated_bpm;
        } else if reading.tier == EnergyTier::Silence {
            self.last_estimated_bpm = None;
        }

        let target_tier = self.resolve_effective_tier(reading.tier);

        if !self.enabled || self.paused_by_manual {
            self.effective_tier = target_tier;
            return (reading, None);
        }

        let Some(p) = profile else {
            self.effective_tier = target_tier;
            return (reading, None);
        };

        let tier_changed = !self.has_initialized_tier || target_tier != self.effective_tier;
        if tier_changed {
            let dec = self.apply_tier_transition(
                p,
                target_tier,
                valid_scene_ids,
                valid_palette_ids,
                beat_pos,
                true,
                true,
            );
            return (reading, Some(dec));
        }

        let rule = p.rule_for(self.effective_tier);
        let eff_interval = self.resolved_effect_rotate_beats(self.effective_tier, p);
        let col_interval = self.resolved_color_rotate_beats(self.effective_tier, p);
        let has_color_pool = !p.color_scene_ids.is_empty()
            || !p.role_color_scene_ids.is_empty()
            || !rule.palette_ids.is_empty();

        if eff_interval > 0.0 && self.next_effect_switch_beat.is_none() {
            self.next_effect_switch_beat =
                compute_next_switch_beat(self.last_effect_switch_beat, eff_interval);
        } else if eff_interval <= 0.0 {
            self.next_effect_switch_beat = None;
        }

        if !rule.keep_baked_scene_colors
            && !self.color_paused_by_manual
            && has_color_pool
            && col_interval > 0.0
        {
            if self.next_color_switch_beat.is_none() {
                self.next_color_switch_beat =
                    compute_next_switch_beat(self.last_color_switch_beat, col_interval);
            }
        } else {
            self.next_color_switch_beat = None;
        }

        let effect_due = self
            .next_effect_switch_beat
            .is_some_and(|target| beat_pos >= target);
        let role_due = self.update_role_schedules_and_check_due(p, eff_interval, beat_pos);
        let color_due = !rule.keep_baked_scene_colors
            && !self.color_paused_by_manual
            && has_color_pool
            && self
                .next_color_switch_beat
                .is_some_and(|target| beat_pos >= target);

        if effect_due || role_due || color_due {
            let dec = self.apply_tier_transition_ex(
                p,
                self.effective_tier,
                valid_scene_ids,
                valid_palette_ids,
                beat_pos,
                effect_due,
                color_due,
                false,
            );
            return (reading, Some(dec));
        }

        let want_half_time = self.should_use_half_time(rule, &reading);
        if want_half_time != self.auto_half_time_active {
            self.auto_half_time_active = want_half_time;
            let (speed_multiplier, speed_frozen) = if want_half_time {
                self.speed_override_active = true;
                (Some(0.5), None)
            } else if let Some(m) = rule.speed_multiplier {
                self.speed_override_active = true;
                (Some(m), None)
            } else {
                self.speed_override_active = false;
                (self.saved_speed_multiplier, self.saved_speed_frozen)
            };
            let dec = AutoPilotDecision {
                managed_bank: p.effective_bank().to_string(),
                current_scene_id: self.current_scene_id.clone(),
                speed_multiplier,
                speed_frozen,
                dimmer_ceiling: rule.dimmer_ceiling.map(|v| v.clamp(0.0, 1.0)),
                ..Default::default()
            };
            return (reading, Some(dec));
        }

        (reading, None)
    }

    fn should_use_half_time(&self, rule: &EnergyTierRuleDef, reading: &EnergyReading) -> bool {
        rule.speed_multiplier.is_none()
            && self.last_estimated_bpm.is_some_and(|b| b > 152.0)
            && (reading.pulse_regularity < 0.55 || reading.sub_sustain > 0.50)
    }

    /// Immediately re-applies live modifiers, pool edits, and rotation changes when the active
    /// `EnergyProfileDef` is edited while Auto-Pilot is already running.
    pub fn sync_profile_update(
        &mut self,
        profile: &EnergyProfileDef,
        valid_scene_ids: &[String],
        valid_palette_ids: &[String],
        beat_pos: f64,
    ) -> Option<AutoPilotDecision> {
        if !self.enabled || self.paused_by_manual {
            return None;
        }
        if let Some(ref active_id) = self.active_profile_id {
            if active_id != &profile.id {
                return None;
            }
        } else {
            self.active_profile_id = Some(profile.id.clone());
        }

        let beat_pos = if self.has_initialized_tier {
            beat_pos.max(self.last_beat_pos)
        } else {
            beat_pos
        };
        self.last_beat_pos = beat_pos;
        let tier = self.resolve_effective_tier(self.estimator.current_tier());
        let rule = profile.rule_for(tier);

        let scene_missing_from_pool = match self.current_scene_id.as_ref() {
            Some(cur) => !rule.scene_ids.contains(cur) || !valid_scene_ids.contains(cur),
            None => !rule.scene_ids.is_empty(),
        };
        let eff_interval = self.resolved_effect_rotate_beats(tier, profile);
        self.next_effect_switch_beat =
            compute_next_switch_beat(self.last_effect_switch_beat, eff_interval);
        let effect_due = self
            .next_effect_switch_beat
            .is_some_and(|target| beat_pos >= target);
        let _ = self.update_role_schedules_and_check_due(profile, eff_interval, beat_pos);
        let pick_scene = scene_missing_from_pool || effect_due;

        let scene_preserves = self
            .current_scene_id
            .as_ref()
            .is_some_and(|sid| profile.preserve_color_scene_ids.contains(sid));
        let wants_baked = rule.keep_baked_scene_colors || scene_preserves;
        let using_color_bank =
            !profile.color_scene_ids.is_empty() || !profile.role_color_scene_ids.is_empty();
        let any_role_color_active = self.current_role_color_scenes.values().any(|v| v.is_some());
        let color_mismatch = if wants_baked {
            self.current_palette_id.is_some()
                || self.current_color_scene_id.is_some()
                || any_role_color_active
        } else if self.color_paused_by_manual {
            false
        } else if using_color_bank {
            let generic_mismatch = if profile.color_scene_ids.is_empty() {
                self.current_color_scene_id.is_some()
            } else {
                match self.current_color_scene_id.as_ref() {
                    Some(cur) => {
                        !profile.color_scene_ids.contains(cur) || !valid_scene_ids.contains(cur)
                    }
                    None => true,
                }
            };
            let role_missing = profile.role_color_scene_ids.iter().any(|(role, pool)| {
                match self
                    .current_role_color_scenes
                    .get(role)
                    .and_then(|o| o.as_ref())
                {
                    Some(cur) => !pool.contains(cur) || !valid_scene_ids.contains(cur),
                    None => pool.iter().any(|id| valid_scene_ids.contains(id)),
                }
            });
            let role_stale = self.current_role_color_scenes.iter().any(|(role, cur)| {
                cur.is_some() && !profile.role_color_scene_ids.contains_key(role)
            });
            generic_mismatch || role_missing || role_stale
        } else {
            self.current_color_scene_id.is_some()
                || any_role_color_active
                || match self.current_palette_id.as_ref() {
                    Some(cur) => {
                        !rule.palette_ids.contains(cur) || !valid_palette_ids.contains(cur)
                    }
                    None => !rule.palette_ids.is_empty(),
                }
        };
        let col_interval = self.resolved_color_rotate_beats(tier, profile);
        let has_color_pool = using_color_bank || !rule.palette_ids.is_empty();
        self.next_color_switch_beat =
            if !wants_baked && !self.color_paused_by_manual && has_color_pool {
                compute_next_switch_beat(self.last_color_switch_beat, col_interval)
            } else {
                None
            };
        let color_due = self
            .next_color_switch_beat
            .is_some_and(|target| beat_pos >= target);
        let pick_color = color_mismatch || color_due;

        Some(self.apply_tier_transition_ex(
            profile,
            tier,
            valid_scene_ids,
            valid_palette_ids,
            beat_pos,
            pick_scene,
            pick_color,
            false,
        ))
    }

    /// Drives beat-quantized Effect/Color rotation even when live audio capture is inactive
    /// (for example when testing Auto-Pilot with a forced tier).
    pub fn tick_beat_rotation_fallback(
        &mut self,
        now_sec: f64,
        beat_pos: f64,
        profile: Option<&EnergyProfileDef>,
        valid_scene_ids: &[String],
        valid_palette_ids: &[String],
    ) -> Option<AutoPilotDecision> {
        if !self.enabled || self.paused_by_manual {
            return None;
        }
        // Skip if live audio callback is actively driving ticks
        if let Some(last_audio) = self.last_audio_tick_sec {
            if (now_sec - last_audio) < 0.15 {
                return None;
            }
        }
        let p = profile?;
        let beat_pos = if self.has_initialized_tier {
            beat_pos.max(self.last_beat_pos)
        } else {
            beat_pos
        };
        self.last_beat_pos = beat_pos;
        let target_tier = self.resolve_effective_tier(self.estimator.current_tier());
        let tier_changed = !self.has_initialized_tier || target_tier != self.effective_tier;
        if tier_changed {
            return Some(self.apply_tier_transition(
                p,
                target_tier,
                valid_scene_ids,
                valid_palette_ids,
                beat_pos,
                true,
                true,
            ));
        }

        let rule = p.rule_for(self.effective_tier);
        let eff_interval = self.resolved_effect_rotate_beats(self.effective_tier, p);
        let col_interval = self.resolved_color_rotate_beats(self.effective_tier, p);
        let has_color_pool = !p.color_scene_ids.is_empty()
            || !p.role_color_scene_ids.is_empty()
            || !rule.palette_ids.is_empty();

        if eff_interval > 0.0 && self.next_effect_switch_beat.is_none() {
            self.next_effect_switch_beat =
                compute_next_switch_beat(self.last_effect_switch_beat, eff_interval);
        } else if eff_interval <= 0.0 {
            self.next_effect_switch_beat = None;
        }

        if !rule.keep_baked_scene_colors
            && !self.color_paused_by_manual
            && has_color_pool
            && col_interval > 0.0
        {
            if self.next_color_switch_beat.is_none() {
                self.next_color_switch_beat =
                    compute_next_switch_beat(self.last_color_switch_beat, col_interval);
            }
        } else {
            self.next_color_switch_beat = None;
        }

        let effect_due = self
            .next_effect_switch_beat
            .is_some_and(|target| beat_pos >= target);
        let role_due = self.update_role_schedules_and_check_due(p, eff_interval, beat_pos);
        let color_due = !rule.keep_baked_scene_colors
            && !self.color_paused_by_manual
            && has_color_pool
            && self
                .next_color_switch_beat
                .is_some_and(|target| beat_pos >= target);
        if effect_due || role_due || color_due {
            return Some(self.apply_tier_transition_ex(
                p,
                self.effective_tier,
                valid_scene_ids,
                valid_palette_ids,
                beat_pos,
                effect_due,
                color_due,
                false,
            ));
        }
        None
    }

    fn update_role_schedules_and_check_due(
        &mut self,
        profile: &EnergyProfileDef,
        eff_interval: f64,
        beat_pos: f64,
    ) -> bool {
        let mut any_due = false;
        for &role in profile.role_pools.keys() {
            if self
                .current_role_scenes
                .get(&role)
                .and_then(|o| o.as_ref())
                .is_none()
            {
                self.role_next_switch_beat.remove(&role);
                continue;
            }
            let role_interval = if eff_interval > 0.0 {
                (eff_interval * Self::role_rotation_scale(role)).max(4.0)
            } else {
                0.0
            };
            if role_interval > 0.0 {
                let next_entry = self.role_next_switch_beat.entry(role).or_insert(None);
                if next_entry.is_none() {
                    let last = self
                        .role_last_switch_beat
                        .get(&role)
                        .copied()
                        .unwrap_or(self.last_effect_switch_beat);
                    *next_entry = compute_next_switch_beat(last, role_interval);
                }
                if next_entry.is_some_and(|t| beat_pos >= t) {
                    any_due = true;
                }
            } else {
                self.role_next_switch_beat.insert(role, None);
            }
        }
        any_due
    }

    fn resolve_effective_tier(&self, detected: EnergyTier) -> EnergyTier {
        if let Some(forced) = self.forced_tier {
            forced
        } else if self.tier_locked {
            self.locked_tier
        } else {
            detected
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn apply_tier_transition(
        &mut self,
        profile: &EnergyProfileDef,
        tier: EnergyTier,
        valid_scene_ids: &[String],
        valid_palette_ids: &[String],
        beat_pos: f64,
        pick_scene: bool,
        pick_color: bool,
    ) -> AutoPilotDecision {
        self.apply_tier_transition_ex(
            profile,
            tier,
            valid_scene_ids,
            valid_palette_ids,
            beat_pos,
            pick_scene,
            pick_color,
            pick_scene,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn apply_tier_transition_ex(
        &mut self,
        profile: &EnergyProfileDef,
        tier: EnergyTier,
        valid_scene_ids: &[String],
        valid_palette_ids: &[String],
        beat_pos: f64,
        pick_scene: bool,
        pick_color: bool,
        force_all_roles: bool,
    ) -> AutoPilotDecision {
        self.effective_tier = tier;
        self.has_initialized_tier = true;
        self.last_beat_pos = beat_pos;

        let rule = profile.rule_for(tier);
        if pick_scene {
            self.auto_effect_step = self.auto_effect_step.wrapping_add(1);
        }
        if pick_color {
            self.auto_color_step = self.auto_color_step.wrapping_add(1);
        }
        let eff_interval = self.resolved_effect_rotate_beats(tier, profile);
        let col_interval = self.resolved_color_rotate_beats(tier, profile);
        let reading = self.estimator.last_reading();
        let beatless = reading.beatless_factor >= 0.55;
        let fade_scale = self.effective_fade_scale(profile);
        let want_half_time = self.should_use_half_time(rule, &reading);
        self.auto_half_time_active = want_half_time;

        let base_transition_fade = rule
            .transition_fade_sec
            .map(|f| (f * fade_scale).clamp(0.0, 10.0));
        let transition_fade_sec = if beatless {
            Some(base_transition_fade.unwrap_or(2.5).clamp(2.5, 4.0))
        } else {
            base_transition_fade
        };
        let palette_fade_sec = if beatless {
            (profile.palette_fade_sec * fade_scale).clamp(2.5, 4.0)
        } else {
            (profile.palette_fade_sec * fade_scale).clamp(0.0, 10.0)
        };

        let (speed_multiplier, speed_frozen) = if want_half_time {
            self.speed_override_active = true;
            (Some(0.5), None)
        } else if let Some(m) = rule.speed_multiplier {
            self.speed_override_active = true;
            (Some(m), None)
        } else if self.speed_override_active {
            self.speed_override_active = false;
            (self.saved_speed_multiplier, self.saved_speed_frozen)
        } else {
            (None, None)
        };

        let kick_flash_enabled = if beatless {
            self.kick_flash_override_active = true;
            Some(false)
        } else if let Some(kf) = rule.kick_flash_enabled {
            self.kick_flash_override_active = true;
            Some(kf)
        } else if self.kick_flash_override_active {
            self.kick_flash_override_active = false;
            self.saved_kick_flash_enabled
        } else {
            None
        };

        let mut decision = AutoPilotDecision {
            managed_bank: profile.effective_bank().to_string(),
            current_scene_id: self.current_scene_id.clone(),
            transition_fade_sec,
            palette_fade_sec,
            speed_multiplier,
            speed_frozen,
            kick_flash_enabled,
            dimmer_ceiling: rule.dimmer_ceiling.map(|v| v.clamp(0.0, 1.0)),
            ..Default::default()
        };

        if pick_scene {
            let mut eligible_scenes: Vec<String> = rule
                .scene_ids
                .iter()
                .filter(|id| valid_scene_ids.contains(id))
                .cloned()
                .collect();
            if beatless && !profile.strobe_or_step_scene_ids.is_empty() {
                let smooth_only: Vec<String> = eligible_scenes
                    .iter()
                    .filter(|id| !profile.strobe_or_step_scene_ids.contains(id))
                    .cloned()
                    .collect();
                if !smooth_only.is_empty() {
                    eligible_scenes = smooth_only;
                }
            }
            let bag = self.scene_bags.entry(tier).or_insert_with(ShuffleBag::new);
            if let Some(next_scene) = bag.next_item(&eligible_scenes, &mut self.rng_state) {
                if let Some(prev) = self.current_scene_id.clone() {
                    if prev != next_scene {
                        self.scene_history.push(prev);
                        if self.scene_history.len() > 16 {
                            self.scene_history.remove(0);
                        }
                    }
                }
                self.current_scene_id = Some(next_scene.clone());
                self.last_effect_switch_beat = beat_pos;
                self.next_effect_switch_beat = compute_next_switch_beat(beat_pos, eff_interval);
                decision.trigger_scene_id = Some(next_scene.clone());
                decision.current_scene_id = Some(next_scene);
            } else if tier == EnergyTier::Silence || !profile.role_pools.is_empty() {
                // Empty Silence pool or fully role-categorized rig cleanly releases the generic managed scene
                if self.current_scene_id.is_some() {
                    self.current_scene_id = None;
                    decision.release_managed_scene = true;
                }
                decision.current_scene_id = None;
                self.last_effect_switch_beat = beat_pos;
                self.next_effect_switch_beat = None;
            }
        }

        // Evaluate per-role Auto-Pilot lanes (Wash, PixelBar, Blinder, Strobe)
        for role in FixtureRole::ALL {
            if let Some(pools) = profile.role_pools.get(&role) {
                let mut eligible: Vec<String> = pools
                    .for_tier(tier)
                    .iter()
                    .filter(|id| valid_scene_ids.contains(id))
                    .cloned()
                    .collect();
                if beatless && !profile.strobe_or_step_scene_ids.is_empty() {
                    let smooth_only: Vec<String> = eligible
                        .iter()
                        .filter(|id| !profile.strobe_or_step_scene_ids.contains(id))
                        .cloned()
                        .collect();
                    if role == FixtureRole::Strobe || !smooth_only.is_empty() {
                        eligible = smooth_only;
                    }
                }
                let cur_opt = self
                    .current_role_scenes
                    .get(&role)
                    .and_then(|o| o.as_ref())
                    .cloned();
                if eligible.is_empty() {
                    if cur_opt.is_some() {
                        self.current_role_scenes.insert(role, None);
                        self.role_next_switch_beat.remove(&role);
                        decision.role_lane_actions.push(RoleLaneAction {
                            role,
                            managed_bank: role.autopilot_bank_name().to_string(),
                            trigger_scene_id: None,
                            release_managed_scene: true,
                            transition_fade_sec,
                        });
                    }
                } else {
                    let role_interval = if eff_interval > 0.0 {
                        (eff_interval * Self::role_rotation_scale(role)).max(4.0)
                    } else {
                        0.0
                    };
                    let cur_invalid = match cur_opt.as_ref() {
                        Some(c) => !eligible.contains(c),
                        None => true,
                    };
                    let role_due = self
                        .role_next_switch_beat
                        .get(&role)
                        .and_then(|o| *o)
                        .is_some_and(|target| beat_pos >= target);
                    if force_all_roles || cur_invalid || role_due {
                        let bag = self
                            .role_scene_bags
                            .entry((role, tier))
                            .or_insert_with(ShuffleBag::new);
                        if let Some(next_scene) = bag.next_item(&eligible, &mut self.rng_state) {
                            self.current_role_scenes
                                .insert(role, Some(next_scene.clone()));
                            self.role_last_switch_beat.insert(role, beat_pos);
                            self.role_next_switch_beat
                                .insert(role, compute_next_switch_beat(beat_pos, role_interval));
                            decision.role_lane_actions.push(RoleLaneAction {
                                role,
                                managed_bank: role.autopilot_bank_name().to_string(),
                                trigger_scene_id: Some(next_scene),
                                release_managed_scene: false,
                                transition_fade_sec,
                            });
                        }
                    }
                }
            } else if self.current_role_scenes.remove(&role).flatten().is_some() {
                self.role_next_switch_beat.remove(&role);
                decision.role_lane_actions.push(RoleLaneAction {
                    role,
                    managed_bank: role.autopilot_bank_name().to_string(),
                    trigger_scene_id: None,
                    release_managed_scene: true,
                    transition_fade_sec,
                });
            }
        }

        let any_role_active = self.current_role_scenes.values().any(|v| v.is_some());
        let silence_blackout =
            tier == EnergyTier::Silence && self.current_scene_id.is_none() && !any_role_active;
        if silence_blackout {
            let prev_palette = self.current_palette_id.clone();
            if self.current_color_scene_id.is_some() {
                self.current_color_scene_id = None;
                decision.release_color_scene = true;
            }
            decision.role_color_actions = self.drain_role_color_release_actions();
            if prev_palette.is_some() {
                self.current_palette_id = None;
                decision.palette_override_changed = true;
                decision.prev_palette_id = prev_palette;
                decision.active_palette_id = None;
            }
            if pick_color {
                self.last_color_switch_beat = beat_pos;
            }
            self.next_color_switch_beat = None;
            return decision;
        }

        if pick_color || pick_scene {
            let scene_preserves_colors = self
                .current_scene_id
                .as_ref()
                .is_some_and(|sid| profile.preserve_color_scene_ids.contains(sid));
            let prev_palette = self.current_palette_id.clone();
            let adapt = profile.style_adaptation.clamp(0.0, 1.0);
            let want_bright = (reading.normalized_energy * 0.6 + reading.spectral_brightness * 0.4)
                .clamp(0.0, 1.0);
            let allow_alert =
                tier == EnergyTier::High && !beatless && reading.normalized_energy > 0.72;
            let score_mood = |mood: PaletteMoodScore| -> f32 {
                palette_mood_weight_ex(tier, &mood, beatless, want_bright, allow_alert)
            };

            if rule.keep_baked_scene_colors || scene_preserves_colors {
                if self.current_color_scene_id.is_some() {
                    self.current_color_scene_id = None;
                    decision.release_color_scene = true;
                }
                decision
                    .role_color_actions
                    .extend(self.drain_role_color_release_actions());
                if self.current_palette_id.is_some() {
                    self.current_palette_id = None;
                    decision.palette_override_changed = true;
                    decision.prev_palette_id = prev_palette;
                    decision.active_palette_id = None;
                }
                if pick_color {
                    self.last_color_switch_beat = beat_pos;
                }
                self.next_color_switch_beat = None;
            } else if !profile.color_scene_ids.is_empty()
                || !profile.role_color_scene_ids.is_empty()
            {
                // Dual-layer Studio Color bank mode: run Color scenes on `__autopilot_color__`
                // and/or per-role `__autopilot_color_<role>__` lanes, mirroring the leading
                // palette_ref onto `__autopilot__` so 2D shaders stay in sync across roles.
                let generic_color_missing = !profile.color_scene_ids.is_empty()
                    && match self.current_color_scene_id.as_ref() {
                        Some(cur) => {
                            !profile.color_scene_ids.contains(cur) || !valid_scene_ids.contains(cur)
                        }
                        None => true,
                    };
                let generic_color_stale =
                    profile.color_scene_ids.is_empty() && self.current_color_scene_id.is_some();
                let any_role_color_missing =
                    profile.role_color_scene_ids.iter().any(|(role, pool)| {
                        match self
                            .current_role_color_scenes
                            .get(role)
                            .and_then(|o| o.as_ref())
                        {
                            Some(cur) => !pool.contains(cur) || !valid_scene_ids.contains(cur),
                            None => pool.iter().any(|id| valid_scene_ids.contains(id)),
                        }
                    });
                let any_role_color_stale =
                    self.current_role_color_scenes.iter().any(|(role, cur)| {
                        cur.is_some() && !profile.role_color_scene_ids.contains_key(role)
                    });
                if !self.color_paused_by_manual
                    && (pick_color
                        || generic_color_missing
                        || generic_color_stale
                        || any_role_color_missing
                        || any_role_color_stale)
                {
                    let mut chosen_palette: Option<String> = None;
                    let mut any_color_picked = false;

                    if !profile.color_scene_ids.is_empty() {
                        let eligible_colors: Vec<String> = profile
                            .color_scene_ids
                            .iter()
                            .filter(|id| valid_scene_ids.contains(id))
                            .cloned()
                            .collect();
                        let next_pick =
                            if adapt > 0.05 && !profile.color_scene_mood_scores.is_empty() {
                                self.color_scene_bag.next_weighted_item(
                                    &eligible_colors,
                                    &mut self.rng_state,
                                    |id| {
                                        profile
                                            .color_scene_mood_scores
                                            .get(id)
                                            .copied()
                                            .map(score_mood)
                                            .unwrap_or(1.0)
                                    },
                                )
                            } else {
                                self.color_scene_bag
                                    .next_item(&eligible_colors, &mut self.rng_state)
                            };
                        if let Some(next_col_scene) = next_pick {
                            chosen_palette = profile
                                .color_scene_palettes
                                .get(&next_col_scene)
                                .filter(|pid| valid_palette_ids.contains(pid))
                                .cloned();
                            self.current_color_scene_id = Some(next_col_scene.clone());
                            decision.trigger_color_scene_id = Some(next_col_scene);
                            if decision.release_manual_color_banks.is_empty() {
                                decision.release_manual_color_banks =
                                    profile.color_bank_names.clone();
                            }
                            any_color_picked = true;
                        } else if self.current_color_scene_id.is_some() {
                            self.current_color_scene_id = None;
                            decision.release_color_scene = true;
                        }
                    } else if self.current_color_scene_id.is_some() {
                        self.current_color_scene_id = None;
                        decision.release_color_scene = true;
                    }

                    // Release any role color lanes whose role no longer has a color pool
                    let stale_roles: Vec<FixtureRole> = self
                        .current_role_color_scenes
                        .keys()
                        .copied()
                        .filter(|r| !profile.role_color_scene_ids.contains_key(r))
                        .collect();
                    for r in stale_roles {
                        if self
                            .current_role_color_scenes
                            .remove(&r)
                            .flatten()
                            .is_some()
                        {
                            decision.role_color_actions.push(RoleColorLaneAction {
                                role: r,
                                color_bank: r.autopilot_color_bank_name().to_string(),
                                trigger_color_scene_id: None,
                                release_color_scene: true,
                            });
                        }
                    }

                    // Order role color lanes largest pool first so the broadest pool leads
                    // palette choice and secondary role color banks match that palette when possible.
                    let mut role_pools_sorted: Vec<(FixtureRole, Vec<String>)> = profile
                        .role_color_scene_ids
                        .iter()
                        .map(|(&r, ids)| {
                            let elig: Vec<String> = ids
                                .iter()
                                .filter(|id| valid_scene_ids.contains(id))
                                .cloned()
                                .collect();
                            (r, elig)
                        })
                        .collect();
                    role_pools_sorted.sort_by(|(ra, ea), (rb, eb)| {
                        eb.len().cmp(&ea.len()).then_with(|| ra.cmp(rb))
                    });

                    for (role, eligible_role_colors) in role_pools_sorted {
                        if eligible_role_colors.is_empty() {
                            if self
                                .current_role_color_scenes
                                .get(&role)
                                .and_then(|o| o.as_ref())
                                .is_some()
                            {
                                self.current_role_color_scenes.insert(role, None);
                                decision.role_color_actions.push(RoleColorLaneAction {
                                    role,
                                    color_bank: role.autopilot_color_bank_name().to_string(),
                                    trigger_color_scene_id: None,
                                    release_color_scene: true,
                                });
                            }
                            continue;
                        }

                        let matched_pick = chosen_palette.as_ref().and_then(|pal| {
                            let matches: Vec<String> = eligible_role_colors
                                .iter()
                                .filter(|id| {
                                    profile
                                        .color_scene_palettes
                                        .get(id.as_str())
                                        .is_some_and(|p| p == pal)
                                })
                                .cloned()
                                .collect();
                            if matches.is_empty() {
                                None
                            } else if matches.len() == 1 {
                                let id = matches[0].clone();
                                self.role_color_bags
                                    .entry(role)
                                    .or_insert_with(ShuffleBag::new)
                                    .record_picked(&id);
                                Some(id)
                            } else {
                                let bag = self
                                    .role_color_bags
                                    .entry(role)
                                    .or_insert_with(ShuffleBag::new);
                                bag.next_item(&matches, &mut self.rng_state)
                            }
                        });

                        let next_role_col = matched_pick.or_else(|| {
                            let bag = self
                                .role_color_bags
                                .entry(role)
                                .or_insert_with(ShuffleBag::new);
                            if adapt > 0.05 && !profile.color_scene_mood_scores.is_empty() {
                                bag.next_weighted_item(
                                    &eligible_role_colors,
                                    &mut self.rng_state,
                                    |id| {
                                        profile
                                            .color_scene_mood_scores
                                            .get(id)
                                            .copied()
                                            .map(score_mood)
                                            .unwrap_or(1.0)
                                    },
                                )
                            } else {
                                bag.next_item(&eligible_role_colors, &mut self.rng_state)
                            }
                        });

                        if let Some(next_col_scene) = next_role_col {
                            if chosen_palette.is_none() {
                                chosen_palette = profile
                                    .color_scene_palettes
                                    .get(&next_col_scene)
                                    .filter(|pid| valid_palette_ids.contains(pid))
                                    .cloned();
                            }
                            self.current_role_color_scenes
                                .insert(role, Some(next_col_scene.clone()));
                            decision.role_color_actions.push(RoleColorLaneAction {
                                role,
                                color_bank: role.autopilot_color_bank_name().to_string(),
                                trigger_color_scene_id: Some(next_col_scene),
                                release_color_scene: false,
                            });
                            any_color_picked = true;
                        }
                    }

                    if any_color_picked {
                        self.current_palette_id = chosen_palette.clone();
                        self.last_color_switch_beat = beat_pos;
                        self.next_color_switch_beat =
                            compute_next_switch_beat(beat_pos, col_interval);
                        decision.palette_override_changed = true;
                        decision.prev_palette_id = prev_palette;
                        decision.active_palette_id = chosen_palette;
                    } else if self.current_palette_id.is_some() {
                        self.current_palette_id = None;
                        self.next_color_switch_beat = None;
                        decision.palette_override_changed = true;
                        decision.prev_palette_id = prev_palette;
                        decision.active_palette_id = None;
                    }
                }
            } else {
                // Legacy fallback: no Studio Color bank tagged -> release color layer and use tier palette_ids
                if self.current_color_scene_id.is_some() {
                    self.current_color_scene_id = None;
                    decision.release_color_scene = true;
                }
                decision
                    .role_color_actions
                    .extend(self.drain_role_color_release_actions());
                if pick_color || self.current_palette_id.is_none() {
                    let eligible_palettes: Vec<String> = rule
                        .palette_ids
                        .iter()
                        .filter(|id| valid_palette_ids.contains(id))
                        .cloned()
                        .collect();
                    let bag = self
                        .palette_bags
                        .entry(tier)
                        .or_insert_with(ShuffleBag::new);
                    let next_pick = if adapt > 0.05 && !profile.palette_mood_scores.is_empty() {
                        bag.next_weighted_item(&eligible_palettes, &mut self.rng_state, |id| {
                            profile
                                .palette_mood_scores
                                .get(id)
                                .copied()
                                .map(score_mood)
                                .unwrap_or(1.0)
                        })
                    } else {
                        bag.next_item(&eligible_palettes, &mut self.rng_state)
                    };
                    if let Some(next_pal) = next_pick {
                        self.current_palette_id = Some(next_pal.clone());
                        self.last_color_switch_beat = beat_pos;
                        self.next_color_switch_beat =
                            compute_next_switch_beat(beat_pos, col_interval);
                        decision.palette_override_changed = true;
                        decision.prev_palette_id = prev_palette;
                        decision.active_palette_id = Some(next_pal);
                    } else if self.current_palette_id.is_some() {
                        self.current_palette_id = None;
                        self.last_color_switch_beat = beat_pos;
                        self.next_color_switch_beat = None;
                        decision.palette_override_changed = true;
                        decision.prev_palette_id = prev_palette;
                        decision.active_palette_id = None;
                    }
                }
            }
        }

        decision
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_profile() -> EnergyProfileDef {
        let mut p = EnergyProfileDef::new_default("ep_club", "Club");
        p.attack_sec = 0.2;
        p.release_sec = 0.5;
        p.low.scene_ids = vec!["sc_low_1".into(), "sc_low_2".into()];
        p.low.palette_ids = vec!["pal_cool".into(), "pal_deep".into()];
        p.low.effect_rotate_auto = false;
        p.low.color_rotate_auto = false;
        p.low.effect_rotate_beats = 8.0;
        p.low.color_rotate_beats = 16.0;
        p.medium.effect_rotate_auto = false;
        p.medium.color_rotate_auto = false;
        p.high.scene_ids = vec!["sc_hi_1".into(), "sc_hi_2".into(), "sc_hi_3".into()];
        p.high.palette_ids = vec!["pal_fire".into(), "pal_neon".into()];
        p.high.effect_rotate_auto = false;
        p.high.color_rotate_auto = false;
        p.high.effect_rotate_beats = 8.0;
        p.high.color_rotate_beats = 16.0;
        p.high.speed_multiplier = Some(2.0);
        p.high.kick_flash_enabled = Some(true);
        p
    }

    #[test]
    fn auto_rotate_beats_adapts_to_tier_bpm_color_and_varies_deterministically() {
        // Silence always holds
        assert_eq!(
            resolve_auto_rotate_beats(EnergyTier::Silence, 128.0, 0.0, 0.5, false, 1),
            0.0
        );
        assert_eq!(
            resolve_auto_rotate_beats(EnergyTier::Silence, 128.0, 0.0, 0.5, true, 1),
            0.0
        );

        // Always picks clean power-of-2 musical phrases in valid bounds
        let valid_fx = [8.0, 16.0, 32.0, 64.0];
        let valid_col = [16.0, 32.0, 64.0, 128.0];
        for tier in [EnergyTier::Low, EnergyTier::Medium, EnergyTier::High] {
            for bpm in [70.0f32, 120.0, 174.0] {
                for seed in 0..24u64 {
                    let fx = resolve_auto_rotate_beats(tier, bpm, 0.2, 0.5, false, seed);
                    let col = resolve_auto_rotate_beats(tier, bpm, 0.2, 0.5, true, seed);
                    assert!(valid_fx.contains(&fx), "unexpected fx beats {fx}");
                    assert!(valid_col.contains(&col), "unexpected col beats {col}");
                    // Same inputs + seed -> color holds ~2x longer than FX
                    assert!(
                        col >= fx,
                        "color ({col}) should hold at least as long as fx ({fx})"
                    );
                }
            }
        }

        // Average phrase length is shorter on High than Low, and slower BPM uses shorter beat counts
        let avg = |tier: EnergyTier, bpm: f32, is_color: bool| -> f64 {
            let sum: f64 = (0..64u64)
                .map(|s| resolve_auto_rotate_beats(tier, bpm, 0.0, 0.5, is_color, s))
                .sum();
            sum / 64.0
        };
        assert!(avg(EnergyTier::High, 128.0, false) < avg(EnergyTier::Low, 128.0, false));
        assert!(avg(EnergyTier::Medium, 75.0, false) < avg(EnergyTier::Medium, 170.0, false));
        assert!(avg(EnergyTier::Medium, 128.0, true) > avg(EnergyTier::Medium, 128.0, false));

        // Deterministic for identical seed, varies across seeds for High tier
        assert_eq!(
            resolve_auto_rotate_beats(EnergyTier::High, 128.0, 0.3, 0.7, false, 42),
            resolve_auto_rotate_beats(EnergyTier::High, 128.0, 0.3, 0.7, false, 42)
        );
        let distinct: std::collections::HashSet<u32> = (0..32u64)
            .map(|s| resolve_auto_rotate_beats(EnergyTier::High, 128.0, 0.3, 0.7, false, s) as u32)
            .collect();
        assert!(
            distinct.len() >= 2,
            "expected organic variation across seeds, got {distinct:?}"
        );
    }

    #[test]
    fn autopilot_auto_rotate_mode_drives_switches_and_reports_countdowns() {
        let mut p = EnergyProfileDef::new_default("ep_auto", "Auto");
        assert!(p.low.effect_rotate_auto && p.low.color_rotate_auto);
        assert!(p.medium.effect_rotate_auto && p.medium.color_rotate_auto);
        assert!(p.high.effect_rotate_auto && p.high.color_rotate_auto);
        assert!(!p.silence.effect_rotate_auto && !p.silence.color_rotate_auto);

        p.high.scene_ids = vec!["sc_hi_1".into(), "sc_hi_2".into()];
        p.high.palette_ids = vec!["pal_fire".into(), "pal_neon".into()];
        // Even if fixed beat fields are 0, auto mode must still schedule rotations
        p.high.effect_rotate_beats = 0.0;
        p.high.color_rotate_beats = 0.0;

        let scenes = vec!["sc_hi_1".into(), "sc_hi_2".into()];
        let palettes = vec!["pal_fire".into(), "pal_neon".into()];
        let mut ctrl = EnergyAutoPilotController::new(77);
        ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::High),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&p),
            &scenes,
            &palettes,
            0.0,
        );

        let st0 = ctrl.status_at(Some(&p), 0.0);
        assert!(st0.beats_until_next_effect.is_some());
        assert!(st0.beats_until_next_color.is_some());

        let mut fx_switches = 0usize;
        let mut col_switches = 0usize;
        for beat in 1..=64 {
            let (_, dec) = ctrl.process_audio_tick(
                LiveAudioMetrics::default(),
                (beat as f64) * 0.5,
                beat as f64,
                Some(&p),
                &scenes,
                &palettes,
            );
            if let Some(d) = dec {
                if d.trigger_scene_id.is_some() {
                    fx_switches += 1;
                }
                if d.palette_override_changed {
                    col_switches += 1;
                }
            }
        }
        assert!(
            fx_switches >= 2,
            "expected multiple auto FX switches, got {fx_switches}"
        );
        assert!(
            col_switches >= 1,
            "expected at least one auto color switch, got {col_switches}"
        );
    }

    #[test]
    fn shuffle_bag_avoids_immediate_repeats_across_reshuffles() {
        let mut bag = ShuffleBag::new();
        let pool = vec!["a".to_string(), "b".to_string(), "c".to_string()];
        let mut rng = 42u64;
        let mut prev: Option<String> = None;
        for _ in 0..30 {
            let item = bag.next_item(&pool, &mut rng).unwrap();
            assert_ne!(prev.as_deref(), Some(item.as_str()));
            prev = Some(item);
        }
    }

    #[test]
    fn autopilot_rotates_effects_and_colors_independently_and_respects_manual_pause() {
        let p = sample_profile();
        let scenes = vec![
            "sc_low_1".into(),
            "sc_low_2".into(),
            "sc_hi_1".into(),
            "sc_hi_2".into(),
            "sc_hi_3".into(),
        ];
        let palettes = vec![
            "pal_cool".into(),
            "pal_deep".into(),
            "pal_fire".into(),
            "pal_neon".into(),
        ];
        let mut ctrl = EnergyAutoPilotController::new(99);

        // Enable forced High tier
        let init = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::High),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&p),
            &scenes,
            &palettes,
            0.0,
        );
        let first_scene = init.trigger_scene_id.clone().expect("initial high scene");
        let first_pal = init
            .active_palette_id
            .clone()
            .expect("initial high palette");
        assert_eq!(init.speed_multiplier, Some(2.0));
        assert_eq!(init.kick_flash_enabled, Some(true));

        // At beat 8: effect rotates, color stays
        let (_, dec8) = ctrl.process_audio_tick(
            LiveAudioMetrics::default(),
            4.0,
            8.0,
            Some(&p),
            &scenes,
            &palettes,
        );
        let dec8 = dec8.expect("effect rotation at beat 8");
        assert!(dec8.trigger_scene_id.is_some());
        assert_ne!(dec8.trigger_scene_id.as_deref(), Some(first_scene.as_str()));
        assert!(!dec8.palette_override_changed);

        // At beat 16: both effect and color rotate
        let (_, dec16) = ctrl.process_audio_tick(
            LiveAudioMetrics::default(),
            8.0,
            16.0,
            Some(&p),
            &scenes,
            &palettes,
        );
        let dec16 = dec16.expect("rotation at beat 16");
        assert!(dec16.trigger_scene_id.is_some());
        assert!(dec16.palette_override_changed);
        assert_ne!(dec16.active_palette_id.as_deref(), Some(first_pal.as_str()));

        // Overlay bank trigger does NOT pause Auto-Pilot
        assert!(!ctrl.notify_manual_scene_trigger(Some("Overlay"), Some(&p)));
        assert!(!ctrl.is_paused_by_manual());

        // Triggering in Auto-Pilot target bank pauses cleanly
        assert!(ctrl.notify_manual_scene_trigger(Some(DEFAULT_AUTOPILOT_BANK), Some(&p)));
        assert!(ctrl.is_paused_by_manual());

        // Disabling restores saved manual speed & kick flash
        let off = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: false,
                ..Default::default()
            },
            2.0,
            true,
            Some(&p),
            &scenes,
            &palettes,
            20.0,
        );
        assert!(off.restore_manual_modifiers);
        assert_eq!(off.speed_multiplier, Some(1.0));
        assert_eq!(off.kick_flash_enabled, Some(false));
    }

    #[test]
    fn kick_flash_divider_gates_flashes_to_every_nth_kick() {
        let mut ctrl = EnergyAutoPilotController::new(7);
        let mut fired_indices = Vec::new();
        for i in 0..16u64 {
            let m = LiveAudioMetrics {
                kick_triggered: true,
                kick_pulse: 1.0,
                ..Default::default()
            };
            let p = ctrl.filter_kick_pulse(m, (i as f64) * 0.5, 8);
            if p > 0.9 {
                fired_indices.push(i);
            }
        }
        assert_eq!(fired_indices, vec![0, 8]);
    }

    #[test]
    fn live_profile_edits_update_modifiers_and_rotation_immediately() {
        let mut p = sample_profile();
        let scenes = vec!["sc_hi_1".into(), "sc_hi_2".into(), "sc_hi_3".into()];
        let palettes = vec!["pal_fire".into(), "pal_neon".into()];
        let mut ctrl = EnergyAutoPilotController::new(123);

        let init = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::High),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&p),
            &scenes,
            &palettes,
            0.0,
        );
        let first_scene = init.trigger_scene_id.clone().unwrap();
        assert_eq!(init.speed_multiplier, Some(2.0));

        // Edit speed multiplier, dimmer ceiling, and shorten effect_rotate_beats from 8 -> 4 at beat 5
        p.high.speed_multiplier = Some(0.5);
        p.high.dimmer_ceiling = Some(0.4);
        p.high.kick_flash_enabled = Some(false);
        p.high.effect_rotate_beats = 4.0;

        let dec = ctrl
            .sync_profile_update(&p, &scenes, &palettes, 5.0)
            .expect("live sync decision");
        assert_eq!(dec.speed_multiplier, Some(0.5));
        assert_eq!(dec.dimmer_ceiling, Some(0.4));
        assert_eq!(dec.kick_flash_enabled, Some(false));
        assert!(dec.trigger_scene_id.is_some());
        assert_ne!(dec.trigger_scene_id.as_deref(), Some(first_scene.as_str()));

        // Fallback beat rotation fires without live audio callbacks at beat 9 (5 + 4)
        let rot = ctrl
            .tick_beat_rotation_fallback(4.5, 9.0, Some(&p), &scenes, &palettes)
            .expect("fallback beat rotation");
        assert!(rot.trigger_scene_id.is_some());
    }

    #[test]
    fn style_adaptation_modulates_fades_and_routes_snare_accents_on_syncopated_sub_grooves() {
        let mut p = sample_profile();
        p.style_adaptation = 0.8;
        p.high.transition_fade_sec = Some(1.0);
        p.palette_fade_sec = 1.0;
        let scenes = vec!["sc_hi_1".into(), "sc_hi_2".into()];
        let palettes = vec!["pal_fire".into(), "pal_neon".into()];

        // 1. Prime controller with steady 4/4 techno -> tighter fades & kick-driven accents
        let mut techno_ctrl = EnergyAutoPilotController::new(11);
        let mut t = 0.0;
        for step in 0..320 {
            let is_kick = step % 9 == 0;
            let m = LiveAudioMetrics {
                rms_level: 0.30,
                bass_energy: if is_kick { 0.72 } else { 0.12 },
                high_energy: 0.42,
                kick_triggered: is_kick,
                snare_triggered: step % 18 == 4,
                kick_pulse: if is_kick { 1.0 } else { 0.0 },
                ..Default::default()
            };
            techno_ctrl.process_audio_tick(m, t, t * 2.13, Some(&p), &scenes, &palettes);
            t += 0.05;
        }
        let techno_dec = techno_ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::High),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&p),
            &scenes,
            &palettes,
            100.0,
        );

        // 2. Prime controller with syncopated 808 sub groove -> smoother fades & snare-driven accents
        let mut hiphop_ctrl = EnergyAutoPilotController::new(11);
        let kick_steps = [0usize, 7, 21, 28, 45, 52, 69, 76];
        let mut t2 = 0.0;
        for step in 0..320 {
            let phase = step % 80;
            let is_kick = kick_steps.contains(&phase);
            let m = LiveAudioMetrics {
                rms_level: 0.30,
                bass_energy: if is_kick { 0.62 } else { 0.48 },
                high_energy: 0.09,
                kick_triggered: is_kick,
                snare_triggered: phase % 20 == 10,
                ..Default::default()
            };
            hiphop_ctrl.process_audio_tick(m, t2, t2 * 1.6, Some(&p), &scenes, &palettes);
            t2 += 0.05;
        }
        let hiphop_dec = hiphop_ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::High),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&p),
            &scenes,
            &palettes,
            100.0,
        );

        assert!(
            techno_dec.transition_fade_sec.unwrap() < 0.85,
            "expected 4/4 techno fade < 0.85s, got {:?}",
            techno_dec.transition_fade_sec
        );
        assert!(
            hiphop_dec.transition_fade_sec.unwrap() > 1.10,
            "expected syncopated 808 fade > 1.10s, got {:?}",
            hiphop_dec.transition_fade_sec
        );

        // On syncopated 808 groove, a kick alone does not fire accent flash, whereas a snare does
        let kick_only = LiveAudioMetrics {
            kick_triggered: true,
            kick_pulse: 1.0,
            snare_triggered: false,
            snare_pulse: 0.0,
            ..Default::default()
        };
        let snare_only = LiveAudioMetrics {
            kick_triggered: false,
            kick_pulse: 0.0,
            snare_triggered: true,
            snare_pulse: 1.0,
            ..Default::default()
        };
        assert_eq!(
            hiphop_ctrl.filter_accent_pulse(kick_only, 20.0, 4, p.style_adaptation),
            0.0
        );
        assert!(hiphop_ctrl.filter_accent_pulse(snare_only, 20.5, 4, p.style_adaptation) > 0.9);
    }

    #[test]
    fn dual_layer_color_bank_runs_parallel_to_fx_and_supports_manual_color_override() {
        let mut p = sample_profile();
        p.color_bank_names = vec!["Colors".into()];
        p.color_scene_ids = vec!["sc_col_ocean".into(), "sc_col_fire".into()];
        p.color_scene_palettes
            .insert("sc_col_ocean".into(), "pal_ocean".into());
        p.color_scene_palettes
            .insert("sc_col_fire".into(), "pal_fire".into());

        let scenes = vec![
            "sc_hi_1".into(),
            "sc_hi_2".into(),
            "sc_col_ocean".into(),
            "sc_col_fire".into(),
        ];
        let palettes = vec!["pal_ocean".into(), "pal_fire".into()];
        let mut ctrl = EnergyAutoPilotController::new(99);

        // 1. Enabling Auto-Pilot triggers BOTH an FX scene (`__autopilot__`) AND a Color scene (`__autopilot_color__`)
        let init = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::High),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&p),
            &scenes,
            &palettes,
            0.0,
        );
        assert!(init.trigger_scene_id.is_some());
        assert!(init.trigger_color_scene_id.is_some());
        assert_eq!(init.color_bank, DEFAULT_AUTOPILOT_COLOR_BANK);
        assert!(init.palette_override_changed);
        assert!(init.active_palette_id.is_some());

        // 2. Clicking a manual Color button in Studio's `Colors` bank yields ONLY the Color layer
        // without pausing FX Auto-Pilot, and crossfades active 2D shaders to that color's palette.
        let manual_dec = ctrl
            .notify_manual_scene_trigger_ex("sc_col_fire", Some("Colors"), Some(&p))
            .expect("manual color override decision");
        assert!(!ctrl.is_paused_by_manual());
        assert!(manual_dec.release_color_scene);
        assert_eq!(manual_dec.active_palette_id.as_deref(), Some("pal_fire"));

        // 3. Clicking Next Color resumes automatic color rotation and releases the manual Colors bank
        let resumed = ctrl.trigger_next(AutoPilotNextKind::Color, &p, &scenes, &palettes, 8.0);
        assert!(resumed.trigger_color_scene_id.is_some());
        assert_eq!(
            resumed.release_manual_color_banks,
            vec!["Colors".to_string()]
        );
    }

    #[test]
    fn silence_tier_releases_color_scene_and_palette_override() {
        let mut p = sample_profile();
        p.silence.scene_ids.clear();
        p.silence.palette_ids.clear();
        p.color_scene_ids = vec!["sc_col_fire".into()];
        p.color_scene_palettes
            .insert("sc_col_fire".into(), "pal_fire".into());

        let scenes = vec!["sc_hi_1".into(), "sc_hi_2".into(), "sc_col_fire".into()];
        let palettes = vec!["pal_fire".into()];
        let mut ctrl = EnergyAutoPilotController::new(11);

        let high = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::High),
                resume_if_paused: true,
            },
            0.0,
            false,
            Some(&p),
            &scenes,
            &palettes,
            0.0,
        );
        assert!(high.trigger_scene_id.is_some());
        assert_eq!(high.trigger_color_scene_id.as_deref(), Some("sc_col_fire"));

        // Switch forced tier to Silence -> empty silence FX + silence pool must release BOTH FX & Color
        let sil = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::Silence),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&p),
            &scenes,
            &palettes,
            2.0,
        );
        assert!(sil.release_managed_scene);
        assert!(
            sil.release_color_scene,
            "silence must release __autopilot_color__"
        );
        assert!(sil.trigger_color_scene_id.is_none());
        assert!(sil.palette_override_changed);
        assert!(sil.active_palette_id.is_none());
    }

    #[test]
    fn phrase_boundaries_half_time_beatless_exclusion_and_oklab_mood_palettes() {
        // Phrase boundaries align to interval multiples
        assert!(!rotation_boundary_crossed(3.9, 0.0, 4.0));
        assert!(rotation_boundary_crossed(4.0, 0.0, 4.0));
        assert!(rotation_boundary_crossed(8.1, 4.0, 4.0));

        // 174 BPM breakbeat triggers 0.5x half-time; beatless widens fades & excludes strobe scenes
        let mut p = sample_profile();
        p.low.scene_ids = vec!["sc_low_smooth".into(), "sc_low_strobe".into()];
        p.strobe_or_step_scene_ids = vec!["sc_low_strobe".into()];
        // Use a 3-item palette pool so weighted shuffle bag chooses between non-repeated options
        p.low.palette_ids = vec!["pal_warm".into(), "pal_sunset".into(), "pal_police".into()];
        p.palette_mood_scores.insert(
            "pal_warm".into(),
            PaletteMoodScore {
                warmth: 0.9,
                chroma: 0.5,
                contrast: 0.25,
                is_alert_strobe: false,
            },
        );
        p.palette_mood_scores.insert(
            "pal_sunset".into(),
            PaletteMoodScore {
                warmth: 0.85,
                chroma: 0.65,
                contrast: 0.30,
                is_alert_strobe: false,
            },
        );
        p.palette_mood_scores.insert(
            "pal_police".into(),
            PaletteMoodScore {
                warmth: 0.2,
                chroma: 1.0,
                contrast: 0.95,
                is_alert_strobe: true,
            },
        );

        let scenes = vec![
            "sc_low_smooth".into(),
            "sc_low_strobe".into(),
            "sc_hi_1".into(),
        ];
        let palettes = vec!["pal_warm".into(), "pal_sunset".into(), "pal_police".into()];
        let mut ctrl = EnergyAutoPilotController::new(7);
        ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: None,
                resume_if_paused: true,
            },
            0.0,
            false,
            Some(&p),
            &scenes,
            &palettes,
            0.0,
        );

        // Feed fast 174 BPM breakbeat (tempo_conf=0.8) -> half-time speed_multiplier 0.5x
        let dnb_metrics = LiveAudioMetrics {
            rms_level: 0.65,
            bass_energy: 0.60,
            mid_energy: 0.40,
            high_energy: 0.70,
            estimated_bpm: Some(174.0),
            tempo_confidence: 0.85,
            ..Default::default()
        };
        let mut saw_half_time = false;
        for step in 1..=80 {
            let t = step as f64 * 0.05;
            let (_, dec) =
                ctrl.process_audio_tick(dnb_metrics, t, t * 2.9, Some(&p), &scenes, &palettes);
            if let Some(d) = dec {
                if d.speed_multiplier == Some(0.5) {
                    saw_half_time = true;
                }
            }
        }
        assert!(
            saw_half_time,
            "expected automatic 0.5x half-time scaling at 174 BPM"
        );

        // Now test beatless ambient Low passage with strobe exclusion & palette mood weighting
        let mut ctrl2 = EnergyAutoPilotController::new(13);
        ctrl2.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::Low),
                resume_if_paused: true,
            },
            0.0,
            false,
            Some(&p),
            &scenes,
            &palettes,
            0.0,
        );
        let ambient = LiveAudioMetrics {
            rms_level: 0.22,
            bass_energy: 0.05,
            mid_energy: 0.28,
            high_energy: 0.10,
            estimated_bpm: None,
            tempo_confidence: 0.0,
            ..Default::default()
        };
        let mut picked_scenes = Vec::new();
        let mut picked_pals = Vec::new();
        for step in 1..=120 {
            let t = step as f64 * 0.05;
            let (_, dec) =
                ctrl2.process_audio_tick(ambient, t, t * 2.0, Some(&p), &scenes, &palettes);
            if let Some(d) = dec {
                if let Some(ref s) = d.trigger_scene_id {
                    picked_scenes.push(s.clone());
                    assert!(
                        d.transition_fade_sec.unwrap_or(0.0) >= 2.0,
                        "expected widened ambient fade, got {:?}",
                        d.transition_fade_sec
                    );
                }
                if let Some(ref pal) = d.active_palette_id {
                    picked_pals.push(pal.clone());
                }
            }
        }
        // Trigger manual Next cycles under beatless low state
        for i in 0..8 {
            let d = ctrl2.trigger_next(
                AutoPilotNextKind::Both,
                &p,
                &scenes,
                &palettes,
                20.0 + i as f64 * 8.0,
            );
            if let Some(s) = d.trigger_scene_id {
                picked_scenes.push(s);
            }
            if let Some(pal) = d.active_palette_id {
                picked_pals.push(pal);
            }
        }
        assert!(
            picked_scenes.iter().all(|s| s != "sc_low_strobe"),
            "beatless Low state must exclude strobe scene, got {picked_scenes:?}"
        );
        let calm_count = picked_pals
            .iter()
            .filter(|id| *id == "pal_warm" || *id == "pal_sunset")
            .count();
        let police_count = picked_pals.iter().filter(|id| *id == "pal_police").count();
        assert!(
            calm_count > police_count,
            "OKLAB mood scoring should prefer calm palettes over Emergency Red Blue in Low/beatless (calm={calm_count}, police={police_count})"
        );
        // Verify direct weighted sampling strongly favors calm over alert strobe across 50 fresh draws
        let mut bag_hits = 0usize;
        let full_pool = vec!["pal_warm".to_string(), "pal_police".to_string()];
        let score_fn = |id: &str| {
            let m = p.palette_mood_scores.get(id).copied().unwrap();
            if m.is_alert_strobe {
                0.05
            } else {
                3.0
            }
        };
        for seed in 1u64..=50 {
            let mut bag = ShuffleBag::new();
            let mut rng = seed * 997 + 1;
            if bag
                .next_weighted_item(&full_pool, &mut rng, score_fn)
                .as_deref()
                == Some("pal_warm")
            {
                bag_hits += 1;
            }
        }
        assert!(
            bag_hits >= 42,
            "weighted shuffle bag should strongly favor calm palette ({bag_hits}/50)"
        );
    }

    #[test]
    fn zero_config_three_tier_fallback_resolves_tagged_untagged_and_procedural_shows() {
        use crate::show::xml::{ColorPaletteDef, DurationUnit, FxBlockDef, FxElementDef, SceneDef};

        // Tier 3: Zero scenes + patched fixtures (cell_count = 12) -> Procedural __auto_* pools
        let t3 = resolve_show_autopilot_profile_with_assets(
            &[],
            &[],
            &[],
            &[],
            &std::collections::BTreeMap::new(),
            &[],
            12,
        );
        assert_eq!(t3.silence.scene_ids, vec!["__auto_idle_warm"]);
        assert!(!t3.low.scene_ids.is_empty());
        assert!(!t3.medium.scene_ids.is_empty());
        assert!(!t3.high.scene_ids.is_empty());
        assert!(!t3.high.palette_ids.is_empty());

        let (blocks, auto_scenes, auto_pals) = build_procedural_autopilot_assets(12, &[]);
        assert!(blocks.len() >= 8);
        assert!(auto_scenes.len() >= 8);
        assert!(auto_pals.len() >= 6);

        // Tier 2: Untagged authored scenes + palettes auto-classify into Low/Med/High
        let scenes = vec![
            SceneDef {
                id: "sc_slow".into(),
                name: "Slow Ambient Wash".into(),
                bank: Some("Look".into()),
                target_group: None,
                priority: 10,
                fade_in_sec: 1.5,
                fade_out_sec: 1.5,
                duration_value: 4.0,
                duration_unit: DurationUnit::Beats,
                block_refs: vec!["blk_slow".into()],
                timeline_ref: None,
                flash_mode: false,
            },
            SceneDef {
                id: "sc_fast".into(),
                name: "Fast Strobe Chase".into(),
                bank: Some("Look".into()),
                target_group: None,
                priority: 10,
                fade_in_sec: 0.0,
                fade_out_sec: 0.1,
                duration_value: 2.0,
                duration_unit: DurationUnit::Beats,
                block_refs: vec!["blk_fast".into()],
                timeline_ref: None,
                flash_mode: false,
            },
        ];
        let fx_lib = vec![
            FxBlockDef {
                id: "blk_slow".into(),
                name: "Slow".into(),
                target_group: None,
                duration_beats: 4.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![FxElementDef::Curve1D {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    waveform: "sine".into(),
                    amplitude: 0.5,
                    offset: 0.4,
                    rate_beats: Some(8.0),
                    speed_hz: None,
                    rate_cycles: None,
                    phase_deg: 0.0,
                    phase_spread_deg: 0.0,
                    duty: None,
                    grayscale: false,
                    color_width: 1.0,
                    gradient: 1.0,
                    angle_deg: 0.0,
                    fx_kind_tag: None,
                    inline_colors: Vec::new(),
                    value_stops: Vec::new(),
                    palette_ref: None,
                    order: None,
                }],
            },
            FxBlockDef {
                id: "blk_fast".into(),
                name: "Fast".into(),
                target_group: None,
                duration_beats: 2.0,
                duration_sec: None,
                loop_block: true,
                elements: vec![FxElementDef::StepChase {
                    trait_name: "dimmer".into(),
                    op: "htp".into(),
                    step_beats: Some(0.25),
                    speed_hz: None,
                    rate_cycles: None,
                    one_way: true,
                    pixels_on: None,
                    active_ratio: Some(0.2),
                    fade: 0.0,
                    amplitude: 1.0,
                    palette_ref: None,
                    chase_color_hex: None,
                    bg_color_hex: None,
                    chase_colors: Vec::new(),
                    color_mode: None,
                    lead_fade: None,
                    tail_fade: None,
                    order: None,
                }],
            },
        ];
        let pals = vec![ColorPaletteDef {
            id: "pal_ocean".into(),
            name: "Ocean".into(),
            hex_start: "#002266".into(),
            hex_end: "#00EEFF".into(),
            colors: vec!["#002266".into(), "#00EEFF".into()],
        }];

        let t2 = resolve_show_autopilot_profile_with_assets(
            &[],
            &scenes,
            &fx_lib,
            &pals,
            &std::collections::BTreeMap::new(),
            &[],
            12,
        );
        assert!(
            t2.low.scene_ids.contains(&"sc_slow".to_string())
                || t2.medium.scene_ids.contains(&"sc_slow".to_string())
        );
        assert!(t2.high.scene_ids.contains(&"sc_fast".to_string()));
        assert!(t2.strobe_or_step_scene_ids.contains(&"sc_fast".to_string()));
        assert_eq!(t2.high.palette_ids, vec!["pal_ocean"]);
    }

    #[test]
    fn filter_accent_pulse_ex_scales_decay_with_reaction_speed_and_style() {
        let mut slow_ctrl = EnergyAutoPilotController::new(1);
        let mut fast_ctrl = EnergyAutoPilotController::new(1);
        let kick = LiveAudioMetrics {
            kick_triggered: true,
            kick_pulse: 1.0,
            ..Default::default()
        };
        let idle = LiveAudioMetrics::default();

        // Trigger initial kick pulse on divider=4
        assert!((slow_ctrl.filter_accent_pulse_ex(kick, 1.0, 4, 0.0, 0.1) - 1.0).abs() < 1e-5);
        assert!((fast_ctrl.filter_accent_pulse_ex(kick, 1.0, 4, 0.0, 1.0) - 1.0).abs() < 1e-5);

        // 150ms later, high reaction_speed decays faster than low reaction_speed
        let p_slow = slow_ctrl.filter_accent_pulse_ex(idle, 1.15, 4, 0.0, 0.1);
        let p_fast = fast_ctrl.filter_accent_pulse_ex(idle, 1.15, 4, 0.0, 1.0);
        assert!(
            p_slow > p_fast + 0.25,
            "slow reaction ({p_slow}) must linger longer than fast reaction ({p_fast})"
        );
    }

    #[test]
    fn countdown_is_strictly_monotonic_at_high_beat_counts_despite_style_drift() {
        let mut p = sample_profile();
        p.style_adaptation = 1.0;
        p.high.effect_rotate_beats = 16.0;
        p.high.color_rotate_beats = 32.0;
        let scenes = vec!["sc_hi_1".into(), "sc_hi_2".into(), "sc_hi_3".into()];
        let palettes = vec!["pal_fire".into(), "pal_neon".into()];

        let mut ctrl = EnergyAutoPilotController::new(23);
        let _ = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::High),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&p),
            &scenes,
            &palettes,
            2000.0,
        );

        let mut prev_eff = ctrl
            .status_at(Some(&p), 2000.0)
            .beats_until_next_effect
            .expect("initial countdown");
        let mut switched = false;
        let mut t = 1.0f64;
        // Advance 20 beats while swinging audio style metrics between 4/4 and syncopated
        for step in 1..=200 {
            let beat = 2000.0 + (step as f64) * 0.1;
            t += 0.05;
            let heavy_sub = (step / 25) % 2 == 1;
            let m = LiveAudioMetrics {
                rms_level: 0.45,
                bass_energy: if heavy_sub { 0.8 } else { 0.2 },
                high_energy: if heavy_sub { 0.1 } else { 0.6 },
                kick_triggered: step % 5 == 0,
                ..Default::default()
            };
            let (_, dec) = ctrl.process_audio_tick(m, t, beat, Some(&p), &scenes, &palettes);
            let cur_eff = ctrl
                .status_at(Some(&p), beat)
                .beats_until_next_effect
                .expect("active countdown");
            if dec.as_ref().is_some_and(|d| d.trigger_scene_id.is_some()) {
                switched = true;
                assert!(
                    cur_eff >= 12.0,
                    "after switch countdown should reset to full interval (~16b), got {cur_eff}"
                );
            } else {
                assert!(
                    cur_eff <= prev_eff + 1e-4,
                    "countdown must NEVER count UP between switches (step={step}, prev={prev_eff}, cur={cur_eff})"
                );
            }
            prev_eff = cur_eff;
        }
        assert!(switched, "expected effect rotation within 20 beats");
    }

    #[test]
    fn inherit_modifiers_preserve_manual_speed_freeze_lock_tier_and_manual_bank_takeover() {
        let mut p = sample_profile();
        p.target_bank = "Bank 1".to_string();
        p.medium.speed_multiplier = None; // Inherit
        p.medium.effect_rotate_beats = 8.0;
        p.medium.color_rotate_beats = 8.0;
        p.medium.dimmer_ceiling = Some(0.6);

        let scenes = vec!["sc_med_1".into(), "sc_med_2".into()];
        let palettes = vec!["pal_warm".into(), "pal_neon".into()];

        let mut ctrl = EnergyAutoPilotController::new(99);
        let init = ctrl.configure_with_frozen(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::Medium),
                resume_if_paused: true,
            },
            1.0,
            false,
            false,
            Some(&p),
            &scenes,
            &palettes,
            0.0,
        );
        let initial_scene = init.current_scene_id.clone();
        let initial_palette = init.active_palette_id.clone();
        assert!(!init.noop);
        assert_eq!(init.dimmer_ceiling, Some(0.6));

        // 1. Lock Tier while playing does NOT re-roll scene/color or wipe dimmer_ceiling
        let lock_dec = ctrl.configure_with_frozen(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(p.id.clone()),
                tier_locked: true,
                forced_tier: Some(EnergyTier::Medium),
                resume_if_paused: true,
            },
            1.0,
            false,
            false,
            Some(&p),
            &scenes,
            &palettes,
            1.0,
        );
        assert!(
            lock_dec.noop,
            "Lock Tier on unpaused running Auto-Pilot must be a noop"
        );
        assert_eq!(ctrl.current_scene_id().map(str::to_string), initial_scene);
        assert_eq!(
            ctrl.current_palette_id().map(str::to_string),
            initial_palette
        );

        // 2. Manual speed & freeze changes on an Inherit tier are NOT clobbered on rotation
        ctrl.notify_manual_speed_multiplier(2.0);
        ctrl.notify_manual_speed_frozen(true);
        let (_, rot_dec) = ctrl.process_audio_tick(
            LiveAudioMetrics {
                rms_level: 0.4,
                bass_energy: 0.4,
                ..Default::default()
            },
            4.0,
            8.0,
            Some(&p),
            &scenes,
            &palettes,
        );
        let rot = rot_dec.expect("expected phrase rotation at beat 8");
        assert_eq!(rot.speed_multiplier, None);
        assert_eq!(rot.speed_frozen, None);

        // 3. Manual trigger in target_bank ("Bank 1") releases overrides & clears current_scene_id
        let takeover = ctrl
            .notify_manual_scene_trigger_ex("sc_manual", Some("Bank 1"), Some(&p))
            .expect("manual takeover on target_bank must return cleanup decision");
        assert!(ctrl.is_paused_by_manual());
        assert!(takeover.restore_manual_modifiers);
        assert!(takeover.release_color_scene);
        assert!(takeover.palette_override_changed);
        assert!(takeover.active_palette_id.is_none());
        assert!(takeover.dimmer_ceiling.is_none());
        assert!(ctrl.current_scene_id().is_none());

        // 4. Disabling Auto-Pilot after manual takeover must NOT release the manual scene, and must restore speed_frozen
        let off = ctrl.configure_with_frozen(
            EnergyAutoPilotConfig {
                enabled: false,
                profile_id: Some(p.id.clone()),
                tier_locked: false,
                forced_tier: None,
                resume_if_paused: false,
            },
            2.0,
            true,
            false,
            Some(&p),
            &scenes,
            &palettes,
            9.0,
        );
        assert!(
            !off.release_managed_scene,
            "must not kill operator's manual scene"
        );
        assert_eq!(off.speed_multiplier, Some(2.0));
        assert_eq!(off.speed_frozen, Some(true));
    }

    #[test]
    fn beat_synced_accent_flash_fires_on_beat_one_ignores_fills_and_anticipates_early_kicks() {
        let mut ctrl = EnergyAutoPilotController::new(7);
        let active_audio = LiveAudioMetrics {
            rms_level: 0.35,
            bass_energy: 0.4,
            tempo_confidence: 0.85,
            ..Default::default()
        };

        // Beat 0 (Beat 1 of Bar 1) fires cleanly
        let p0 = ctrl.filter_accent_pulse_beat_synced(
            active_audio,
            1.0,
            Some(0),
            Some(0.05),
            true,
            4,
            0.5,
            0.35,
        );
        assert!(
            (p0 - 1.0).abs() < 1e-5,
            "expected flash on Beat 1 (beat 0), got {p0}"
        );

        // Double-kick fill on Beats 1, 2, 3 must NOT trigger a flash or shift the bar phase
        let fill_kick = LiveAudioMetrics {
            kick_triggered: true,
            kick_pulse: 1.0,
            ..active_audio
        };
        let p1 = ctrl.filter_accent_pulse_beat_synced(
            fill_kick,
            1.5,
            Some(1),
            Some(0.02),
            true,
            4,
            0.5,
            0.35,
        );
        let p2 = ctrl.filter_accent_pulse_beat_synced(
            fill_kick,
            1.75,
            Some(1),
            Some(0.52),
            true,
            4,
            0.5,
            0.35,
        );
        let p3 = ctrl.filter_accent_pulse_beat_synced(
            fill_kick,
            2.5,
            Some(3),
            Some(0.05),
            true,
            4,
            0.5,
            0.35,
        );
        assert!(
            p1 < 0.8 && p2 < 0.8 && p3 < 0.8,
            "fills on beats 2-4 must not flash: {p1},{p2},{p3}"
        );

        // Early kick right before Beat 4 (Beat 1 of Bar 2) at phase 0.90 anticipates cleanly
        let p_early = ctrl.filter_accent_pulse_beat_synced(
            fill_kick,
            2.95,
            Some(3),
            Some(0.90),
            true,
            4,
            0.5,
            0.35,
        );
        assert!(
            (p_early - 1.0).abs() < 1e-5,
            "early kick before Beat 1 should fire"
        );

        // Crossing into Beat 4 (phase 0.05) 75ms later must NOT double-fire
        let p_after = ctrl.filter_accent_pulse_beat_synced(
            active_audio,
            3.025,
            Some(4),
            Some(0.05),
            true,
            4,
            0.5,
            0.35,
        );
        assert!(
            p_after < 0.95,
            "must not double-fire after early-kick anticipation, got {p_after}"
        );

        // Silent breakdown at Beat 8 (Beat 1 of Bar 3) must NOT flash
        let silent = LiveAudioMetrics {
            rms_level: 0.005,
            tempo_confidence: 0.85,
            ..Default::default()
        };
        let p_silent = ctrl.filter_accent_pulse_beat_synced(
            silent,
            5.0,
            Some(8),
            Some(0.02),
            true,
            4,
            0.5,
            0.35,
        );
        assert!(
            p_silent < 0.1,
            "silent breakdown must not flash on Beat 1, got {p_silent}"
        );
    }

    #[test]
    fn multi_role_autopilot_drives_role_lanes_and_silences_strobes_on_low_and_beatless() {
        use crate::show::patch::{suggest_fixture_role, FixtureRole};

        // Verify OFL suggestion heuristics
        assert_eq!(
            suggest_fixture_role(&["Pixel Bar".into()], 8, false, true),
            Some(FixtureRole::PixelBar)
        );
        assert_eq!(
            suggest_fixture_role(&["Strobe".into()], 1, true, false),
            Some(FixtureRole::Strobe)
        );
        assert_eq!(
            suggest_fixture_role(&["Blinder".into()], 1, false, true),
            Some(FixtureRole::Blinder)
        );
        assert_eq!(
            suggest_fixture_role(&["Color Changer".into()], 1, false, true),
            Some(FixtureRole::Wash)
        );

        let roles = vec![
            Some(FixtureRole::Wash),
            Some(FixtureRole::PixelBar),
            Some(FixtureRole::Blinder),
            Some(FixtureRole::Strobe),
        ];
        let prof = resolve_show_autopilot_profile_with_roles(
            &[],
            &[],
            &[],
            &[],
            &BTreeMap::new(),
            &[],
            16,
            &roles,
        );
        assert_eq!(prof.role_pools.len(), 4);
        assert!(
            prof.low.scene_ids.is_empty(),
            "fully categorized rig should not populate redundant generic pool"
        );
        assert!(prof.role_pools[&FixtureRole::Blinder].low.is_empty());
        assert!(prof.role_pools[&FixtureRole::Strobe].low.is_empty());
        assert!(!prof.role_pools[&FixtureRole::Blinder].high.is_empty());
        assert!(!prof.role_pools[&FixtureRole::Strobe].high.is_empty());

        let valid_scenes: Vec<String> = prof
            .role_pools
            .values()
            .flat_map(|p| {
                p.silence
                    .iter()
                    .chain(p.low.iter())
                    .chain(p.medium.iter())
                    .chain(p.high.iter())
            })
            .cloned()
            .collect();
        let valid_pals = prof.high.palette_ids.clone();

        let mut ctrl = EnergyAutoPilotController::new(42);
        // Enable forced Low: Wash + PixelBar run, Blinder + Strobe stay off
        let low_dec = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(prof.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::Low),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&prof),
            &valid_scenes,
            &valid_pals,
            0.0,
        );
        assert!(low_dec.trigger_scene_id.is_none());
        let low_roles: Vec<FixtureRole> = low_dec
            .role_lane_actions
            .iter()
            .filter(|a| a.trigger_scene_id.is_some())
            .map(|a| a.role)
            .collect();
        assert_eq!(low_roles, vec![FixtureRole::Wash, FixtureRole::PixelBar]);

        // Promote to High: all 4 roles activate simultaneously
        let high_dec = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(prof.id.clone()),
                tier_locked: false,
                forced_tier: Some(EnergyTier::High),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&prof),
            &valid_scenes,
            &valid_pals,
            4.0,
        );
        let status_high = ctrl.status(Some(&prof));
        assert_eq!(status_high.active_role_scenes.len(), 4);
        assert!(high_dec
            .role_lane_actions
            .iter()
            .any(|a| a.role == FixtureRole::Blinder && a.trigger_scene_id.is_some()));
        assert!(high_dec
            .role_lane_actions
            .iter()
            .any(|a| a.role == FixtureRole::Strobe && a.trigger_scene_id.is_some()));

        // Disabling releases all 4 role lanes cleanly
        let off_dec = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: false,
                profile_id: Some(prof.id.clone()),
                tier_locked: false,
                forced_tier: None,
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&prof),
            &valid_scenes,
            &valid_pals,
            8.0,
        );
        assert_eq!(
            off_dec
                .role_lane_actions
                .iter()
                .filter(|a| a.release_managed_scene)
                .count(),
            4
        );
        assert!(ctrl.status(Some(&prof)).active_role_scenes.is_empty());
    }

    #[test]
    fn autopilot_queue_lookahead_prev_scene_and_promote_work_deterministically() {
        let mut prof = EnergyProfileDef::new_default("ep_club", "Club");
        prof.medium.scene_ids = vec!["sc_1".into(), "sc_2".into(), "sc_3".into(), "sc_4".into()];
        prof.medium.effect_rotate_beats = 16.0;
        let valid_scenes = prof.medium.scene_ids.clone();
        let valid_pals: Vec<String> = Vec::new();
        let mut ctrl = EnergyAutoPilotController::new(42);
        ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(prof.id.clone()),
                tier_locked: true,
                forced_tier: Some(EnergyTier::Medium),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&prof),
            &valid_scenes,
            &valid_pals,
            0.0,
        );
        let st0 = ctrl.status(Some(&prof));
        assert!(!st0.upcoming_scene_ids.is_empty());
        assert!(st0.upcoming_scene_ids.len() <= 5);
        assert_eq!(st0.phrase_duration_beats, Some(16.0));
        let first_scene = st0.current_scene_id.clone().expect("initial scene");
        let expected_next = st0.upcoming_scene_ids[0].clone();

        // Next scene matches lookahead[0]
        let dec_next = ctrl.trigger_next(
            AutoPilotNextKind::Scene,
            &prof,
            &valid_scenes,
            &valid_pals,
            4.0,
        );
        assert_eq!(
            dec_next.trigger_scene_id.as_deref(),
            Some(expected_next.as_str())
        );

        // PrevScene rewinds to first_scene
        let dec_prev = ctrl.trigger_next(
            AutoPilotNextKind::PrevScene,
            &prof,
            &valid_scenes,
            &valid_pals,
            8.0,
        );
        assert_eq!(
            dec_prev.trigger_scene_id.as_deref(),
            Some(first_scene.as_str())
        );

        // Promote a specific scene from queue
        let target_promote = "sc_4";
        let dec_prom = ctrl
            .promote_scene(target_promote, &prof, &valid_scenes, 12.0)
            .expect("promote scene");
        assert_eq!(dec_prom.trigger_scene_id.as_deref(), Some(target_promote));
        assert_eq!(
            ctrl.status(Some(&prof)).current_scene_id.as_deref(),
            Some(target_promote)
        );
    }

    #[test]
    fn autopilot_color_pick_releases_manual_color_bank_scenes() {
        let mut prof = sample_profile();
        prof.color_bank_names = vec!["Colors".to_string()];
        prof.color_scene_ids = vec!["sc_col_sunset".to_string(), "sc_col_cyber".to_string()];
        let valid_scenes = vec![
            "sc_low_1".to_string(),
            "sc_med_1".to_string(),
            "sc_high_1".to_string(),
            "sc_col_sunset".to_string(),
            "sc_col_cyber".to_string(),
        ];
        let valid_pals = vec!["pal_warm".to_string(), "pal_neon".to_string()];

        let mut ctrl = EnergyAutoPilotController::new(42);
        let init = ctrl.configure(
            EnergyAutoPilotConfig {
                enabled: true,
                profile_id: Some(prof.id.clone()),
                tier_locked: true,
                forced_tier: Some(EnergyTier::High),
                resume_if_paused: true,
            },
            1.0,
            false,
            Some(&prof),
            &valid_scenes,
            &valid_pals,
            0.0,
        );
        assert!(init.trigger_color_scene_id.is_some());
        assert_eq!(
            init.release_manual_color_banks,
            vec!["Colors".to_string()],
            "starting Auto-Pilot with a Studio Color bank must release any previously active manual scene in that exclusive bank"
        );
    }
}
