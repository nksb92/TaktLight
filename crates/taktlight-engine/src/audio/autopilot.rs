use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::energy::{EnergyEstimatorConfig, EnergyReading, EnergyTier, MusicEnergyEstimator};
use super::live::LiveAudioMetrics;

pub const DEFAULT_AUTOPILOT_BANK: &str = "__autopilot__";
pub const DEFAULT_AUTOPILOT_COLOR_BANK: &str = "__autopilot_color__";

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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed_multiplier: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transition_fade_sec: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kick_flash_enabled: Option<bool>,
    #[serde(default = "default_kick_flash_divider")]
    pub kick_flash_divider: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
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
                speed_multiplier: None,
                transition_fade_sec: Some(0.25),
                kick_flash_enabled: None,
                kick_flash_divider: 8,
                dimmer_ceiling: None,
            },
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
                    FxElementDef::StaticTrait { trait_name, palette_ref, .. }
                    | FxElementDef::Curve1D { trait_name, palette_ref, .. }
                    | FxElementDef::StepChase { trait_name, palette_ref, .. }
                    | FxElementDef::SpatialShader2D { trait_name, palette_ref, .. }
                        if trait_name.eq_ignore_ascii_case("color") =>
                    {
                        if let Some(pid) = palette_ref.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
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
/// Falls back to legacy per-tier `scene_ids` only when `bank_energy_tiers` is empty.
pub fn resolve_show_autopilot_profile(
    profiles: &[EnergyProfileDef],
    scenes: &[crate::show::xml::SceneDef],
    fx_library: &[crate::show::xml::FxBlockDef],
    bank_energy_tiers: &std::collections::BTreeMap<String, EnergyTier>,
    autopilot_color_banks: &[String],
) -> EnergyProfileDef {
    let mut prof = profiles
        .first()
        .cloned()
        .unwrap_or_else(|| EnergyProfileDef::new_default("ep_default", "Auto-Pilot"));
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
    prof
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutoPilotNextKind {
    Scene,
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
}

/// Deterministic xorshift64 shuffle bag ensuring fair playback with zero immediate repeats.
#[derive(Debug, Clone)]
struct ShuffleBag {
    remaining: Vec<String>,
    last_picked: Option<String>,
}

impl ShuffleBag {
    fn new() -> Self {
        Self {
            remaining: Vec::new(),
            last_picked: None,
        }
    }

    fn next_item(&mut self, pool: &[String], rng_state: &mut u64) -> Option<String> {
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
}

fn next_u64(state: &mut u64) -> u64 {
    let mut x = if *state == 0 { 0x9E37_79B9_7F4A_7C15 } else { *state };
    x ^= x << 13;
    x ^= x >> 7;
    x ^= x << 17;
    *state = x;
    x
}

fn fisher_yates_shuffle<T>(slice: &mut [T], rng_state: &mut u64) {
    for i in (1..slice.len()).rev() {
        let j = (next_u64(rng_state) as usize) % (i + 1);
        slice.swap(i, j);
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct AutoPilotDecision {
    pub trigger_scene_id: Option<String>,
    pub release_managed_scene: bool,
    pub managed_bank: String,
    pub trigger_color_scene_id: Option<String>,
    pub release_color_scene: bool,
    pub color_bank: String,
    pub release_manual_color_banks: Vec<String>,
    pub transition_fade_sec: Option<f32>,
    pub palette_override_changed: bool,
    pub active_palette_id: Option<String>,
    pub prev_palette_id: Option<String>,
    pub palette_fade_sec: f32,
    pub speed_multiplier: Option<f32>,
    pub kick_flash_enabled: Option<bool>,
    pub dimmer_ceiling: Option<f32>,
    pub restore_manual_modifiers: bool,
}

impl Default for AutoPilotDecision {
    fn default() -> Self {
        Self {
            trigger_scene_id: None,
            release_managed_scene: false,
            managed_bank: DEFAULT_AUTOPILOT_BANK.to_string(),
            trigger_color_scene_id: None,
            release_color_scene: false,
            color_bank: DEFAULT_AUTOPILOT_COLOR_BANK.to_string(),
            release_manual_color_banks: Vec::new(),
            transition_fade_sec: None,
            palette_override_changed: false,
            active_palette_id: None,
            prev_palette_id: None,
            palette_fade_sec: 0.8,
            speed_multiplier: None,
            kick_flash_enabled: None,
            dimmer_ceiling: None,
            restore_manual_modifiers: false,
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
    current_color_scene_id: Option<String>,
    current_palette_id: Option<String>,
    last_effect_switch_beat: f64,
    last_color_switch_beat: f64,
    last_beat_pos: f64,
    scene_bags: HashMap<EnergyTier, ShuffleBag>,
    palette_bags: HashMap<EnergyTier, ShuffleBag>,
    color_scene_bag: ShuffleBag,
    rng_state: u64,
    saved_speed_multiplier: Option<f32>,
    saved_kick_flash_enabled: Option<bool>,
    kick_hit_count: u64,
    gated_kick_pulse: f32,
    last_kick_filter_sec: Option<f64>,
    last_audio_tick_sec: Option<f64>,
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
            current_color_scene_id: None,
            current_palette_id: None,
            last_effect_switch_beat: 0.0,
            last_color_switch_beat: 0.0,
            last_beat_pos: 0.0,
            scene_bags: HashMap::new(),
            palette_bags: HashMap::new(),
            color_scene_bag: ShuffleBag::new(),
            rng_state: if seed == 0 { 0x5A17_7A47_1164_7001 } else { seed },
            saved_speed_multiplier: None,
            saved_kick_flash_enabled: None,
            kick_hit_count: 0,
            gated_kick_pulse: 0.0,
            last_kick_filter_sec: None,
            last_audio_tick_sec: None,
        }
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
        let decay_rate = if use_snare { 5.5 } else { 7.5 };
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

    pub fn status(&self, profile: Option<&EnergyProfileDef>) -> EnergyAutoPilotStatus {
        let reading = self.estimator.last_reading();
        let (beats_eff, beats_col) = if self.enabled && !self.paused_by_manual {
            if let Some(p) = profile {
                let rule = p.rule_for(self.effective_tier);
                let eff_interval = self.effective_rotate_beats(rule.effect_rotate_beats, p);
                let eff = if eff_interval > 0.0 {
                    Some((eff_interval - (self.last_beat_pos - self.last_effect_switch_beat)).max(0.0) as f32)
                } else {
                    None
                };
                let col_interval = self.effective_rotate_beats(rule.color_rotate_beats, p);
                let has_color_pool = !p.color_scene_ids.is_empty() || !rule.palette_ids.is_empty();
                let col = if col_interval > 0.0
                    && !rule.keep_baked_scene_colors
                    && !self.color_paused_by_manual
                    && has_color_pool
                {
                    Some((col_interval - (self.last_beat_pos - self.last_color_switch_beat)).max(0.0) as f32)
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
        }
    }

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
        let was_enabled = self.enabled;
        let prev_profile = self.active_profile_id.clone();
        let prev_forced = self.forced_tier;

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
            let mut dec = AutoPilotDecision {
                release_managed_scene: was_enabled && self.current_scene_id.is_some(),
                managed_bank: profile
                    .map(|p| p.effective_bank().to_string())
                    .unwrap_or_else(|| DEFAULT_AUTOPILOT_BANK.to_string()),
                release_color_scene: was_enabled && self.current_color_scene_id.is_some(),
                color_bank: DEFAULT_AUTOPILOT_COLOR_BANK.to_string(),
                palette_override_changed: self.current_palette_id.is_some(),
                active_palette_id: None,
                prev_palette_id: self.current_palette_id.take(),
                restore_manual_modifiers: was_enabled,
                speed_multiplier: self.saved_speed_multiplier.take(),
                kick_flash_enabled: self.saved_kick_flash_enabled.take(),
                dimmer_ceiling: None,
                ..Default::default()
            };
            self.current_scene_id = None;
            self.current_color_scene_id = None;
            self.has_initialized_tier = false;
            self.paused_by_manual = false;
            self.color_paused_by_manual = false;
            dec.palette_fade_sec = profile.map(|p| p.palette_fade_sec).unwrap_or(0.8);
            return dec;
        }

        if !was_enabled {
            self.saved_speed_multiplier = Some(current_speed_multiplier);
            self.saved_kick_flash_enabled = Some(current_kick_flash_enabled);
            self.has_initialized_tier = false;
        }

        let profile_changed = prev_profile != self.active_profile_id;
        let forced_changed = prev_forced != self.forced_tier;
        if let Some(p) = profile {
            if !was_enabled || profile_changed || forced_changed || cfg.resume_if_paused {
                let target_tier = self.resolve_effective_tier(self.estimator.current_tier());
                return self.apply_tier_transition(
                    p,
                    target_tier,
                    valid_scene_ids,
                    valid_palette_ids,
                    beat_pos,
                    true,
                    true,
                );
            }
        }
        AutoPilotDecision::default()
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
            return None;
        }
        let p = profile?;
        if !norm_bank.is_empty() && p.color_bank_names.iter().any(|b| b == norm_bank) {
            self.color_paused_by_manual = true;
            self.current_color_scene_id = Some(scene_id.to_string());
            let prev_palette = self.current_palette_id.clone();
            let linked_pal = p.color_scene_palettes.get(scene_id).cloned();
            self.current_palette_id = linked_pal.clone();
            let rule = p.rule_for(self.effective_tier);
            let fade_scale = self.effective_fade_scale(p);
            return Some(AutoPilotDecision {
                managed_bank: p.effective_bank().to_string(),
                release_color_scene: true,
                color_bank: DEFAULT_AUTOPILOT_COLOR_BANK.to_string(),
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

    /// Immediately selects the next random Effect Scene and/or Color Scene in the active tier.
    pub fn trigger_next(
        &mut self,
        kind: AutoPilotNextKind,
        profile: &EnergyProfileDef,
        valid_scene_ids: &[String],
        valid_palette_ids: &[String],
        beat_pos: f64,
    ) -> AutoPilotDecision {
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
        let reading = self.estimator.update(
            metrics.rms_level,
            metrics.bass_energy,
            metrics.high_energy,
            metrics.kick_triggered,
            metrics.snare_triggered,
            now_sec,
            est_cfg,
        );
        self.last_audio_tick_sec = Some(now_sec);
        self.last_beat_pos = beat_pos;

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
        let eff_interval = self.effective_rotate_beats(rule.effect_rotate_beats, p);
        let col_interval = self.effective_rotate_beats(rule.color_rotate_beats, p);
        let has_color_pool = !p.color_scene_ids.is_empty() || !rule.palette_ids.is_empty();
        let effect_due = eff_interval > 0.0
            && (beat_pos - self.last_effect_switch_beat) >= eff_interval;
        let color_due = col_interval > 0.0
            && !rule.keep_baked_scene_colors
            && !self.color_paused_by_manual
            && has_color_pool
            && (beat_pos - self.last_color_switch_beat) >= col_interval;

        if effect_due || color_due {
            let dec = self.apply_tier_transition(
                p,
                self.effective_tier,
                valid_scene_ids,
                valid_palette_ids,
                beat_pos,
                effect_due,
                color_due,
            );
            return (reading, Some(dec));
        }

        (reading, None)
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

        self.last_beat_pos = beat_pos;
        let tier = self.resolve_effective_tier(self.estimator.current_tier());
        let rule = profile.rule_for(tier);

        let scene_missing_from_pool = match self.current_scene_id.as_ref() {
            Some(cur) => !rule.scene_ids.contains(cur) || !valid_scene_ids.contains(cur),
            None => !rule.scene_ids.is_empty(),
        };
        let eff_interval = self.effective_rotate_beats(rule.effect_rotate_beats, profile);
        let effect_due = eff_interval > 0.0
            && (beat_pos - self.last_effect_switch_beat) >= eff_interval;
        let pick_scene = scene_missing_from_pool || effect_due;

        let scene_preserves = self
            .current_scene_id
            .as_ref()
            .is_some_and(|sid| profile.preserve_color_scene_ids.contains(sid));
        let wants_baked = rule.keep_baked_scene_colors || scene_preserves;
        let using_color_bank = !profile.color_scene_ids.is_empty();
        let color_mismatch = if wants_baked {
            self.current_palette_id.is_some() || self.current_color_scene_id.is_some()
        } else if self.color_paused_by_manual {
            false
        } else if using_color_bank {
            match self.current_color_scene_id.as_ref() {
                Some(cur) => {
                    !profile.color_scene_ids.contains(cur) || !valid_scene_ids.contains(cur)
                }
                None => true,
            }
        } else {
            self.current_color_scene_id.is_some()
                || match self.current_palette_id.as_ref() {
                    Some(cur) => {
                        !rule.palette_ids.contains(cur) || !valid_palette_ids.contains(cur)
                    }
                    None => !rule.palette_ids.is_empty(),
                }
        };
        let col_interval = self.effective_rotate_beats(rule.color_rotate_beats, profile);
        let has_color_pool = using_color_bank || !rule.palette_ids.is_empty();
        let color_due = !wants_baked
            && !self.color_paused_by_manual
            && col_interval > 0.0
            && has_color_pool
            && (beat_pos - self.last_color_switch_beat) >= col_interval;
        let pick_color = color_mismatch || color_due;

        Some(self.apply_tier_transition(
            profile,
            tier,
            valid_scene_ids,
            valid_palette_ids,
            beat_pos,
            pick_scene,
            pick_color,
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
        let eff_interval = self.effective_rotate_beats(rule.effect_rotate_beats, p);
        let col_interval = self.effective_rotate_beats(rule.color_rotate_beats, p);
        let has_color_pool = !p.color_scene_ids.is_empty() || !rule.palette_ids.is_empty();
        let effect_due = eff_interval > 0.0
            && (beat_pos - self.last_effect_switch_beat) >= eff_interval;
        let color_due = col_interval > 0.0
            && !rule.keep_baked_scene_colors
            && !self.color_paused_by_manual
            && has_color_pool
            && (beat_pos - self.last_color_switch_beat) >= col_interval;
        if effect_due || color_due {
            return Some(self.apply_tier_transition(
                p,
                self.effective_tier,
                valid_scene_ids,
                valid_palette_ids,
                beat_pos,
                effect_due,
                color_due,
            ));
        }
        None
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
        self.effective_tier = tier;
        self.has_initialized_tier = true;
        self.last_beat_pos = beat_pos;

        let rule = profile.rule_for(tier);
        let fade_scale = self.effective_fade_scale(profile);
        let mut decision = AutoPilotDecision {
            managed_bank: profile.effective_bank().to_string(),
            transition_fade_sec: rule
                .transition_fade_sec
                .map(|f| (f * fade_scale).clamp(0.0, 10.0)),
            palette_fade_sec: (profile.palette_fade_sec * fade_scale).clamp(0.0, 10.0),
            speed_multiplier: rule
                .speed_multiplier
                .or(self.saved_speed_multiplier),
            kick_flash_enabled: rule
                .kick_flash_enabled
                .or(self.saved_kick_flash_enabled),
            dimmer_ceiling: rule.dimmer_ceiling.map(|v| v.clamp(0.0, 1.0)),
            ..Default::default()
        };

        if pick_scene {
            let eligible_scenes: Vec<String> = rule
                .scene_ids
                .iter()
                .filter(|id| valid_scene_ids.contains(id))
                .cloned()
                .collect();
            let bag = self.scene_bags.entry(tier).or_insert_with(ShuffleBag::new);
            if let Some(next_scene) = bag.next_item(&eligible_scenes, &mut self.rng_state) {
                self.current_scene_id = Some(next_scene.clone());
                self.last_effect_switch_beat = beat_pos;
                decision.trigger_scene_id = Some(next_scene);
            } else if tier == EnergyTier::Silence {
                // Empty Silence pool cleanly releases the managed scene to blackout/idle
                if self.current_scene_id.is_some() {
                    self.current_scene_id = None;
                    decision.release_managed_scene = true;
                }
                self.last_effect_switch_beat = beat_pos;
            }
        }

        if pick_color || pick_scene {
            let scene_preserves_colors = self
                .current_scene_id
                .as_ref()
                .is_some_and(|sid| profile.preserve_color_scene_ids.contains(sid));
            let prev_palette = self.current_palette_id.clone();
            if rule.keep_baked_scene_colors || scene_preserves_colors {
                if self.current_color_scene_id.is_some() {
                    self.current_color_scene_id = None;
                    decision.release_color_scene = true;
                }
                if self.current_palette_id.is_some() {
                    self.current_palette_id = None;
                    decision.palette_override_changed = true;
                    decision.prev_palette_id = prev_palette;
                    decision.active_palette_id = None;
                }
                if pick_color {
                    self.last_color_switch_beat = beat_pos;
                }
            } else if !profile.color_scene_ids.is_empty() {
                // Dual-layer Studio Color bank mode: run a Color scene on `__autopilot_color__`
                // and mirror its palette_ref onto `__autopilot__` so 2D shaders stay in sync.
                if !self.color_paused_by_manual
                    && (pick_color || self.current_color_scene_id.is_none())
                {
                    let eligible_colors: Vec<String> = profile
                        .color_scene_ids
                        .iter()
                        .filter(|id| valid_scene_ids.contains(id))
                        .cloned()
                        .collect();
                    if let Some(next_col_scene) = self
                        .color_scene_bag
                        .next_item(&eligible_colors, &mut self.rng_state)
                    {
                        let linked_pal = profile
                            .color_scene_palettes
                            .get(&next_col_scene)
                            .filter(|pid| valid_palette_ids.contains(pid))
                            .cloned();
                        self.current_color_scene_id = Some(next_col_scene.clone());
                        self.current_palette_id = linked_pal.clone();
                        self.last_color_switch_beat = beat_pos;
                        decision.trigger_color_scene_id = Some(next_col_scene);
                        decision.palette_override_changed = true;
                        decision.prev_palette_id = prev_palette;
                        decision.active_palette_id = linked_pal;
                    } else if self.current_color_scene_id.is_some() {
                        self.current_color_scene_id = None;
                        self.current_palette_id = None;
                        decision.release_color_scene = true;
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
                if pick_color || self.current_palette_id.is_none() {
                    let eligible_palettes: Vec<String> = rule
                        .palette_ids
                        .iter()
                        .filter(|id| valid_palette_ids.contains(id))
                        .cloned()
                        .collect();
                    let bag = self.palette_bags.entry(tier).or_insert_with(ShuffleBag::new);
                    if let Some(next_pal) = bag.next_item(&eligible_palettes, &mut self.rng_state) {
                        self.current_palette_id = Some(next_pal.clone());
                        self.last_color_switch_beat = beat_pos;
                        decision.palette_override_changed = true;
                        decision.prev_palette_id = prev_palette;
                        decision.active_palette_id = Some(next_pal);
                    } else if self.current_palette_id.is_some() {
                        self.current_palette_id = None;
                        self.last_color_switch_beat = beat_pos;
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
        p.low.effect_rotate_beats = 8.0;
        p.low.color_rotate_beats = 16.0;
        p.high.scene_ids = vec!["sc_hi_1".into(), "sc_hi_2".into(), "sc_hi_3".into()];
        p.high.palette_ids = vec!["pal_fire".into(), "pal_neon".into()];
        p.high.effect_rotate_beats = 8.0;
        p.high.color_rotate_beats = 16.0;
        p.high.speed_multiplier = Some(2.0);
        p.high.kick_flash_enabled = Some(true);
        p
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
        let first_pal = init.active_palette_id.clone().expect("initial high palette");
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
        let scenes = vec![
            "sc_hi_1".into(),
            "sc_hi_2".into(),
            "sc_hi_3".into(),
        ];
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
        assert!(
            hiphop_ctrl.filter_accent_pulse(snare_only, 20.5, 4, p.style_adaptation) > 0.9
        );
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
        assert_eq!(resumed.release_manual_color_banks, vec!["Colors".to_string()]);
    }
}
