use serde::{Deserialize, Serialize};

use crate::audio::energy::EnergyTier;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SectionKind {
    #[default]
    Intro,
    Verse,
    PreChorus,
    Chorus,
    Build,
    Fill,
    Drop,
    Breakdown,
    Bridge,
    Solo,
    Outro,
}

impl SectionKind {
    pub const ALL: [Self; 11] = [
        Self::Intro,
        Self::Verse,
        Self::PreChorus,
        Self::Chorus,
        Self::Build,
        Self::Fill,
        Self::Drop,
        Self::Breakdown,
        Self::Bridge,
        Self::Solo,
        Self::Outro,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Intro => "intro",
            Self::Verse => "verse",
            Self::PreChorus => "pre_chorus",
            Self::Chorus => "chorus",
            Self::Build => "build",
            Self::Fill => "fill",
            Self::Drop => "drop",
            Self::Breakdown => "breakdown",
            Self::Bridge => "bridge",
            Self::Solo => "solo",
            Self::Outro => "outro",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Intro => "Intro",
            Self::Verse => "Verse",
            Self::PreChorus => "Pre-Chorus",
            Self::Chorus => "Chorus",
            Self::Build => "Build",
            Self::Fill => "Fill / Riser",
            Self::Drop => "Drop",
            Self::Breakdown => "Breakdown",
            Self::Bridge => "Bridge",
            Self::Solo => "Solo",
            Self::Outro => "Outro",
        }
    }

    pub fn color_hex(self) -> &'static str {
        match self {
            Self::Intro => "#2255AA",
            Self::Verse => "#38BDF8",
            Self::PreChorus => "#A855F7",
            Self::Chorus => "#F97316",
            Self::Build => "#8833AA",
            Self::Fill => "#F59E0B",
            Self::Drop => "#FF5500",
            Self::Breakdown => "#1E6B35",
            Self::Bridge => "#14B8A6",
            Self::Solo => "#EC4899",
            Self::Outro => "#4A5A6A",
        }
    }

    pub fn parse_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "verse" => Self::Verse,
            "pre_chorus" | "pre-chorus" | "prechorus" => Self::PreChorus,
            "chorus" => Self::Chorus,
            "build" => Self::Build,
            "fill" | "riser" | "fill_riser" | "fill/riser" | "fill / riser" => Self::Fill,
            "drop" => Self::Drop,
            "breakdown" => Self::Breakdown,
            "bridge" => Self::Bridge,
            "solo" | "instrumental" => Self::Solo,
            "outro" => Self::Outro,
            _ => Self::Intro,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SectionVocabulary {
    #[default]
    Electronic,
    Song,
}

impl SectionVocabulary {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Electronic => "electronic",
            Self::Song => "song",
        }
    }

    pub fn parse_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "song" | "band" | "pop" | "rock" => Self::Song,
            _ => Self::Electronic,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutoZoneDef {
    pub id: String,
    pub start_sec: f64,
    pub end_sec: f64,
    pub section: SectionKind,
    pub detected_tier: EnergyTier,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier_override: Option<EnergyTier>,
    #[serde(default)]
    pub user_edited: bool,
}

impl AutoZoneDef {
    pub fn effective_tier(&self) -> EnergyTier {
        self.tier_override.unwrap_or(self.detected_tier)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AutoScope {
    #[default]
    Full,
    LoopRegion,
}

impl AutoScope {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::LoopRegion => "loop_region",
        }
    }

    pub fn parse_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "loop_region" | "loop" => Self::LoopRegion,
            _ => Self::Full,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AutoTrackMode {
    #[default]
    ReplaceGenerated,
    NewTracks,
}

impl AutoTrackMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ReplaceGenerated => "replace_generated",
            Self::NewTracks => "new_tracks",
        }
    }

    pub fn parse_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "new_tracks" | "new" => Self::NewTracks,
            _ => Self::ReplaceGenerated,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutoTimelineSettingsDef {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile_id: Option<String>,
    #[serde(default = "default_seed")]
    pub seed: u64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub excluded_tiers: Vec<EnergyTier>,
    #[serde(default)]
    pub scope: AutoScope,
    #[serde(default)]
    pub track_mode: AutoTrackMode,
    #[serde(default = "default_beats_per_bar")]
    pub beats_per_bar: u8,
    #[serde(default = "default_phrase_bars")]
    pub phrase_bars: u8,
    #[serde(default = "default_true")]
    pub color_underlay: bool,
    #[serde(default = "default_true")]
    pub role_split: bool,
    #[serde(default = "default_true")]
    pub generate_markers: bool,
    #[serde(default = "default_true")]
    pub automation_curves: bool,
    #[serde(default)]
    pub accents_enabled: bool,
    #[serde(default = "default_accent_density")]
    pub accent_density: f32,
    #[serde(default)]
    pub snare_accents: bool,
    #[serde(default = "default_true")]
    pub drop_hits: bool,
    #[serde(default)]
    pub vocabulary: SectionVocabulary,
}

fn default_seed() -> u64 {
    1
}

fn default_beats_per_bar() -> u8 {
    4
}

fn default_phrase_bars() -> u8 {
    8
}

fn default_true() -> bool {
    true
}

fn default_accent_density() -> f32 {
    0.5
}

impl Default for AutoTimelineSettingsDef {
    fn default() -> Self {
        Self {
            profile_id: None,
            seed: 1,
            excluded_tiers: Vec::new(),
            scope: AutoScope::Full,
            track_mode: AutoTrackMode::ReplaceGenerated,
            beats_per_bar: 4,
            phrase_bars: 8,
            color_underlay: true,
            role_split: true,
            generate_markers: true,
            automation_curves: true,
            accents_enabled: false,
            accent_density: 0.5,
            snare_accents: false,
            drop_hits: true,
            vocabulary: SectionVocabulary::Electronic,
        }
    }
}

impl AutoTimelineSettingsDef {
    pub fn sanitized(&self) -> Self {
        let phrase_bars = match self.phrase_bars {
            4 | 8 | 16 => self.phrase_bars,
            v if v < 6 => 4,
            v if v < 12 => 8,
            _ => 16,
        };
        let mut excluded_tiers = Vec::new();
        for &tier in &self.excluded_tiers {
            if !excluded_tiers.contains(&tier) {
                excluded_tiers.push(tier);
            }
        }
        Self {
            profile_id: self
                .profile_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string),
            seed: self.seed,
            excluded_tiers,
            scope: self.scope,
            track_mode: self.track_mode,
            beats_per_bar: self.beats_per_bar.clamp(2, 8),
            phrase_bars,
            color_underlay: self.color_underlay,
            role_split: self.role_split,
            generate_markers: self.generate_markers,
            automation_curves: self.automation_curves,
            accents_enabled: self.accents_enabled,
            accent_density: if self.accent_density.is_finite() {
                self.accent_density.clamp(0.0, 1.0)
            } else {
                0.5
            },
            snare_accents: self.snare_accents,
            drop_hits: self.drop_hits,
            vocabulary: self.vocabulary,
        }
    }
}
