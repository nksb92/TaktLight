use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

const ONSET_WINDOW_SEC: f64 = 2.5;
pub(crate) const MAX_ONSETS_PER_SEC: f32 = 5.0;
pub(crate) const BASE_COMPOSITE_WEIGHTS: [f32; 5] = [0.34, 0.22, 0.12, 0.14, 0.18];
const AGC_SAMPLE_INTERVAL_SEC: f64 = 0.1;
const STYLE_WINDOW_SEC: f64 = 16.0;
const STYLE_SAMPLE_INTERVAL_SEC: f64 = 0.1;
const MIN_AGC_SPAN: f32 = 0.24;
const MIN_AGC_CEILING: f32 = 0.30;
const BOOTSTRAP_AGC_FLOOR: f32 = 0.04;
const BOOTSTRAP_AGC_CEILING: f32 = 0.72;
const COLD_START_HIGH_CAP_SEC: f64 = 3.0;
const COLD_START_CONTRAST_BYPASS: f32 = 0.20;
const SLOW_CEILING_RISE_TAU_SEC: f64 = 2.0;
const SLOW_CEILING_DECAY_TAU_SEC: f64 = 75.0;
const SLOW_FLOOR_DROP_TAU_SEC: f64 = 2.0;
const SLOW_FLOOR_RISE_TAU_SEC: f64 = 60.0;

/// Musical energy tier classified from live audio analysis.
/// Ordered from lowest to highest so `candidate > current` detects rising energy (drops).
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, Default,
)]
#[serde(rename_all = "snake_case")]
pub enum EnergyTier {
    #[default]
    Silence,
    Low,
    Medium,
    High,
}

impl EnergyTier {
    pub const ALL: [EnergyTier; 4] = [
        EnergyTier::Silence,
        EnergyTier::Low,
        EnergyTier::Medium,
        EnergyTier::High,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Silence => "silence",
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
        }
    }

    pub fn parse_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "low" => Self::Low,
            "medium" | "med" => Self::Medium,
            "high" => Self::High,
            _ => Self::Silence,
        }
    }
}

fn default_style_adaptation() -> f32 {
    0.45
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct EnergyEstimatorConfig {
    pub silence_threshold: f32,
    pub low_to_med_threshold: f32,
    pub med_to_high_threshold: f32,
    pub hysteresis: f32,
    pub attack_sec: f32,
    pub release_sec: f32,
    pub agc_window_sec: f32,
    #[serde(default = "default_style_adaptation")]
    pub style_adaptation: f32,
}

impl Default for EnergyEstimatorConfig {
    fn default() -> Self {
        Self {
            silence_threshold: 0.06,
            low_to_med_threshold: 0.26,
            med_to_high_threshold: 0.70,
            hysteresis: 0.05,
            attack_sec: 0.55,
            release_sec: 2.8,
            agc_window_sec: 18.0,
            style_adaptation: default_style_adaptation(),
        }
    }
}

impl EnergyEstimatorConfig {
    pub fn sanitized(self) -> Self {
        let silence = self.silence_threshold.clamp(0.005, 0.45);
        let low_med = self.low_to_med_threshold.clamp(0.08, 0.85);
        let med_high = self
            .med_to_high_threshold
            .clamp((low_med + 0.08).min(0.95), 0.96);
        Self {
            silence_threshold: silence,
            low_to_med_threshold: low_med,
            med_to_high_threshold: med_high,
            hysteresis: self.hysteresis.clamp(0.0, 0.25),
            attack_sec: self.attack_sec.clamp(0.05, 10.0),
            release_sec: self.release_sec.clamp(0.1, 20.0),
            agc_window_sec: self.agc_window_sec.clamp(4.0, 120.0),
            style_adaptation: self.style_adaptation.clamp(0.0, 1.0),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
pub struct EnergyReading {
    pub raw_energy: f32,
    pub normalized_energy: f32,
    pub onset_density: f32,
    pub tier: EnergyTier,
    pub agc_floor: f32,
    pub agc_ceiling: f32,
    /// Rolling 16s kick-grid regularity (0 = beatless/syncopated, 1 = steady 4-on-the-floor).
    #[serde(default)]
    pub pulse_regularity: f32,
    /// Rolling 16s high-to-total spectral balance (0 = dark/sub-heavy, 1 = bright/synth/hi-hat heavy).
    #[serde(default)]
    pub spectral_brightness: f32,
    /// Rolling 16s sustained bass body vs. transient peaks (0 = punchy/sparse kicks, 1 = sustained 808 sub).
    #[serde(default)]
    pub sub_sustain: f32,
    /// Smoothly tracked beatless/ambient/acoustic factor (`1.0` when steady tempo & onsets are absent).
    #[serde(default)]
    pub beatless_factor: f32,
    /// `true` on the tick an instant spectral bass-drop impact promoted directly to `High`.
    #[serde(default)]
    pub drop_triggered: bool,
}

/// Real-time musical energy estimator with composite spectral/onset scoring,
/// rolling 16s musical texture/style tracking, adaptive AGC, silence gate, and directional hysteresis.
#[derive(Debug, Clone)]
pub struct MusicEnergyEstimator {
    onset_times_sec: VecDeque<f64>,
    kick_times_style_sec: VecDeque<f64>,
    agc_history: VecDeque<(f64, f32)>,
    style_history: VecDeque<(f64, f32, f32)>,
    last_agc_sample_sec: f64,
    last_style_sample_sec: f64,
    last_update_sec: Option<f64>,
    active_audio_sec: f64,
    slow_agc_floor: Option<f32>,
    slow_agc_ceiling: Option<f32>,
    normalized_smooth: f32,
    pulse_regularity_smooth: f32,
    spectral_brightness_smooth: f32,
    sub_sustain_smooth: f32,
    beatless_smooth: f32,
    pre_drop_bass_ema: f32,
    pre_drop_energy_ema: f32,
    last_drop_sec: f64,
    current_tier: EnergyTier,
    pending_tier: Option<EnergyTier>,
    pending_since_sec: f64,
    last_reading: EnergyReading,
}

impl Default for MusicEnergyEstimator {
    fn default() -> Self {
        Self::new()
    }
}

impl MusicEnergyEstimator {
    pub fn new() -> Self {
        Self {
            onset_times_sec: VecDeque::with_capacity(64),
            kick_times_style_sec: VecDeque::with_capacity(64),
            agc_history: VecDeque::with_capacity(300),
            style_history: VecDeque::with_capacity(200),
            last_agc_sample_sec: -10.0,
            last_style_sample_sec: -10.0,
            last_update_sec: None,
            active_audio_sec: 0.0,
            slow_agc_floor: None,
            slow_agc_ceiling: None,
            normalized_smooth: 0.0,
            pulse_regularity_smooth: 0.0,
            spectral_brightness_smooth: 0.5,
            sub_sustain_smooth: 0.0,
            beatless_smooth: 0.0,
            pre_drop_bass_ema: 0.0,
            pre_drop_energy_ema: 0.0,
            last_drop_sec: -10.0,
            current_tier: EnergyTier::Silence,
            pending_tier: None,
            pending_since_sec: 0.0,
            last_reading: EnergyReading::default(),
        }
    }

    pub fn reset(&mut self) {
        self.onset_times_sec.clear();
        self.kick_times_style_sec.clear();
        self.agc_history.clear();
        self.style_history.clear();
        self.last_agc_sample_sec = -10.0;
        self.last_style_sample_sec = -10.0;
        self.last_update_sec = None;
        self.active_audio_sec = 0.0;
        self.slow_agc_floor = None;
        self.slow_agc_ceiling = None;
        self.normalized_smooth = 0.0;
        self.pulse_regularity_smooth = 0.0;
        self.spectral_brightness_smooth = 0.5;
        self.sub_sustain_smooth = 0.0;
        self.beatless_smooth = 0.0;
        self.pre_drop_bass_ema = 0.0;
        self.pre_drop_energy_ema = 0.0;
        self.last_drop_sec = -10.0;
        self.current_tier = EnergyTier::Silence;
        self.pending_tier = None;
        self.pending_since_sec = 0.0;
        self.last_reading = EnergyReading::default();
    }

    pub fn current_tier(&self) -> EnergyTier {
        self.current_tier
    }

    pub fn last_reading(&self) -> EnergyReading {
        self.last_reading
    }

    /// Updates energy estimation from instantaneous audio metrics and timestamp.
    pub fn update(
        &mut self,
        rms_level: f32,
        bass_energy: f32,
        high_energy: f32,
        kick_triggered: bool,
        snare_triggered: bool,
        now_sec: f64,
        config: EnergyEstimatorConfig,
    ) -> EnergyReading {
        self.update_with_context(
            rms_level,
            bass_energy,
            rms_level,
            high_energy,
            kick_triggered,
            snare_triggered,
            0.5,
            now_sec,
            config,
        )
    }

    /// Updates energy estimation with 4-band spectral context (`mid_energy` + `tempo_confidence`)
    /// supporting beatless acoustic/orchestral passages and instant drop detection.
    #[allow(clippy::too_many_arguments)]
    pub fn update_with_context(
        &mut self,
        rms_level: f32,
        bass_energy: f32,
        mid_energy: f32,
        high_energy: f32,
        kick_triggered: bool,
        snare_triggered: bool,
        tempo_confidence: f32,
        now_sec: f64,
        config: EnergyEstimatorConfig,
    ) -> EnergyReading {
        let cfg = config.sanitized();
        let dt = match self.last_update_sec {
            Some(prev) if now_sec >= prev => (now_sec - prev).min(1.0),
            Some(_) => {
                // Non-monotonic timestamp jump: reset sliding windows safely
                self.reset();
                0.02
            }
            None => 0.02,
        };
        self.last_update_sec = Some(now_sec);

        if kick_triggered {
            self.onset_times_sec.push_back(now_sec);
            self.kick_times_style_sec.push_back(now_sec);
        }
        if snare_triggered {
            self.onset_times_sec.push_back(now_sec);
        }
        while let Some(&oldest) = self.onset_times_sec.front() {
            if now_sec - oldest > ONSET_WINDOW_SEC {
                self.onset_times_sec.pop_front();
            } else {
                break;
            }
        }
        while let Some(&oldest) = self.kick_times_style_sec.front() {
            if now_sec - oldest > STYLE_WINDOW_SEC {
                self.kick_times_style_sec.pop_front();
            } else {
                break;
            }
        }

        let onsets_per_sec = (self.onset_times_sec.len() as f32) / (ONSET_WINDOW_SEC as f32);
        let onset_density = (onsets_per_sec / MAX_ONSETS_PER_SEC).clamp(0.0, 1.0);

        let sanitize01 = |v: f32| {
            if v.is_finite() {
                v.clamp(0.0, 1.0)
            } else {
                0.0
            }
        };
        let rms = sanitize01(rms_level);
        let bass = sanitize01(bass_energy);
        let mid = sanitize01(mid_energy);
        let high = sanitize01(high_energy);
        let tempo_conf = sanitize01(tempo_confidence);

        // Rolling 16s style/texture history (sampled at ~10 Hz when signal is above silence floor)
        while let Some(&(ts, _, _)) = self.style_history.front() {
            if now_sec - ts > STYLE_WINDOW_SEC {
                self.style_history.pop_front();
            } else {
                break;
            }
        }
        if rms >= cfg.silence_threshold * 0.8
            && (now_sec - self.last_style_sample_sec) >= STYLE_SAMPLE_INTERVAL_SEC
        {
            self.style_history.push_back((now_sec, bass, high));
            self.last_style_sample_sec = now_sec;
        }

        let (raw_regularity, raw_brightness, raw_sub_sustain) = self.compute_style_features();
        let style_alpha = (1.0 - (-dt / 2.0).exp()) as f32;
        self.pulse_regularity_smooth = (self.pulse_regularity_smooth
            + style_alpha * (raw_regularity - self.pulse_regularity_smooth))
            .clamp(0.0, 1.0);
        self.spectral_brightness_smooth = (self.spectral_brightness_smooth
            + style_alpha * (raw_brightness - self.spectral_brightness_smooth))
            .clamp(0.0, 1.0);
        self.sub_sustain_smooth = (self.sub_sustain_smooth
            + style_alpha * (raw_sub_sustain - self.sub_sustain_smooth))
            .clamp(0.0, 1.0);

        let beatless_target =
            if tempo_conf < 0.25 && onset_density < 0.10 && rms >= cfg.silence_threshold * 0.8 {
                1.0
            } else {
                0.0
            };
        let beatless_alpha = (1.0 - (-dt / 1.0).exp()) as f32;
        self.beatless_smooth = (self.beatless_smooth
            + beatless_alpha * (beatless_target - self.beatless_smooth))
            .clamp(0.0, 1.0);

        // Adaptive composite weights: relentless 4/4 tracks lean slightly more on spectral expansion
        // (highs/RMS), syncopated sub-heavy grooves lean more on RMS/bass sustain, and beatless/acoustic
        // passages redistribute onset weight into mid-band harmonic swells + RMS.
        let adapt = cfg.style_adaptation;
        let driving_4_4 =
            (self.pulse_regularity_smooth * (1.0 - self.sub_sustain_smooth * 0.5)).clamp(0.0, 1.0);
        let syncopated_sub = ((1.0 - self.pulse_regularity_smooth)
            * (0.4 + 0.6 * self.sub_sustain_smooth))
            .clamp(0.0, 1.0);
        let t_drive = adapt * driving_4_4 * 0.7;
        let t_sub = adapt * syncopated_sub * 0.7;
        let t_base = (1.0 - t_drive - t_sub).max(0.0);
        let w_rms_r = t_base * BASE_COMPOSITE_WEIGHTS[0] + t_drive * 0.36 + t_sub * 0.38;
        let w_bass_r = t_base * BASE_COMPOSITE_WEIGHTS[1] + t_drive * 0.18 + t_sub * 0.30;
        let w_mid_r = t_base * BASE_COMPOSITE_WEIGHTS[2] + t_drive * 0.10 + t_sub * 0.10;
        let w_high_r = t_base * BASE_COMPOSITE_WEIGHTS[3] + t_drive * 0.22 + t_sub * 0.10;
        let w_onset_r = t_base * BASE_COMPOSITE_WEIGHTS[4] + t_drive * 0.14 + t_sub * 0.12;

        let b_fac = self.beatless_smooth;
        let w_rms = w_rms_r + b_fac * (0.45 - w_rms_r);
        let w_bass = w_bass_r + b_fac * (0.15 - w_bass_r);
        let w_mid = w_mid_r + b_fac * (0.28 - w_mid_r);
        let w_high = w_high_r + b_fac * (0.12 - w_high_r);
        let w_onset = w_onset_r * (1.0 - b_fac);

        let raw_energy =
            (w_rms * rms + w_bass * bass + w_mid * mid + w_high * high + w_onset * onset_density)
                .clamp(0.0, 1.0);

        // Instant Drop Detection: when an active breakdown/intro suddenly explodes with a kick + bass step-jump,
        // promote immediately to High without waiting `attack_sec`.
        let drop_triggered = self.current_tier >= EnergyTier::Low
            && self.current_tier < EnergyTier::High
            && self.active_audio_sec >= 1.2
            && kick_triggered
            && rms >= cfg.silence_threshold * 1.5
            && bass >= 0.38
            && (bass - self.pre_drop_bass_ema) > 0.22
            && (raw_energy - self.pre_drop_energy_ema) > 0.26
            && (now_sec - self.last_drop_sec) >= 3.0;

        if self.active_audio_sec < 0.2 && rms >= cfg.silence_threshold * 0.8 {
            self.pre_drop_bass_ema = self.pre_drop_bass_ema.max(bass);
            self.pre_drop_energy_ema = self.pre_drop_energy_ema.max(raw_energy);
        } else {
            let bass_ema_tau = if bass < self.pre_drop_bass_ema {
                0.6
            } else {
                1.5
            };
            let bass_ema_alpha = (1.0 - (-dt / bass_ema_tau).exp()) as f32;
            self.pre_drop_bass_ema += bass_ema_alpha * (bass - self.pre_drop_bass_ema);
            let energy_ema_tau = if raw_energy < self.pre_drop_energy_ema {
                0.6
            } else {
                1.5
            };
            let energy_ema_alpha = (1.0 - (-dt / energy_ema_tau).exp()) as f32;
            self.pre_drop_energy_ema += energy_ema_alpha * (raw_energy - self.pre_drop_energy_ema);
        }

        // Rolling AGC history: only record above near-silence so pauses do not collapse dynamic ceiling.
        let agc_window = cfg.agc_window_sec as f64;
        while let Some(&(ts, _)) = self.agc_history.front() {
            if now_sec - ts > agc_window {
                self.agc_history.pop_front();
            } else {
                break;
            }
        }
        if rms >= cfg.silence_threshold * 0.8 {
            self.active_audio_sec += dt;

            // Dual-timescale slow envelopes: remember recent drops (slow ceiling decay)
            // and quiet baselines (slow floor rise) across longer sections without
            // letting flat compressed intros pin to 100%.
            self.slow_agc_ceiling = Some(match self.slow_agc_ceiling {
                None => raw_energy,
                Some(prev) => {
                    let tau = if raw_energy >= prev {
                        SLOW_CEILING_RISE_TAU_SEC
                    } else {
                        SLOW_CEILING_DECAY_TAU_SEC
                    };
                    let a = (1.0 - (-dt / tau).exp()) as f32;
                    prev + a * (raw_energy - prev)
                }
            });
            self.slow_agc_floor = Some(match self.slow_agc_floor {
                None => raw_energy,
                Some(prev) => {
                    let tau = if raw_energy <= prev {
                        SLOW_FLOOR_DROP_TAU_SEC
                    } else {
                        SLOW_FLOOR_RISE_TAU_SEC
                    };
                    let a = (1.0 - (-dt / tau).exp()) as f32;
                    prev + a * (raw_energy - prev)
                }
            });

            if (now_sec - self.last_agc_sample_sec) >= AGC_SAMPLE_INTERVAL_SEC {
                self.agc_history.push_back((now_sec, raw_energy));
                self.last_agc_sample_sec = now_sec;
            }
        } else if self.current_tier == EnergyTier::Silence {
            // Between tracks: reset active-audio warmup and track floor so a new track's
            // intro establishes its own baseline, while slowly decaying session ceiling.
            self.active_audio_sec = 0.0;
            self.slow_agc_floor = None;
            if let Some(prev) = self.slow_agc_ceiling {
                let a = (1.0 - (-dt / SLOW_CEILING_DECAY_TAU_SEC).exp()) as f32;
                let decayed = prev + a * (BOOTSTRAP_AGC_CEILING - prev);
                self.slow_agc_ceiling = Some(decayed);
            }
        }

        let (agc_floor, agc_ceiling, observed_span) = self.compute_agc_bounds();
        let span = (agc_ceiling - agc_floor).max(MIN_AGC_SPAN);
        let norm_instant = if rms < cfg.silence_threshold * 0.65 {
            0.0
        } else {
            let linear = ((raw_energy - agc_floor) / span).clamp(0.0, 1.0);
            // Gentle concave lift counteracts right-skewed musical peaks so steady grooves
            // occupy the Medium band rather than bunching below low_to_med_threshold.
            linear.powf(0.82)
        };

        // Smooth normalized energy with slightly faster upward tracking than downward decay
        let tau = if norm_instant >= self.normalized_smooth {
            0.25
        } else {
            0.48
        };
        let alpha = (1.0 - (-dt / tau).exp()) as f32;
        self.normalized_smooth = (self.normalized_smooth
            + alpha * (norm_instant - self.normalized_smooth))
            .clamp(0.0, 1.0);

        if drop_triggered {
            self.current_tier = EnergyTier::High;
            self.pending_tier = None;
            self.last_drop_sec = now_sec;
            self.normalized_smooth = self
                .normalized_smooth
                .max((cfg.med_to_high_threshold + cfg.hysteresis).clamp(0.0, 1.0));
        } else {
            let mut candidate = self.classify_candidate_tier(rms, self.normalized_smooth, cfg);
            // Cap cold-start promotion at Medium on flat/compressed intros until the AGC
            // has warmed up or observed genuine dynamic contrast (e.g. quiet intro -> drop).
            if candidate == EnergyTier::High
                && self.active_audio_sec < COLD_START_HIGH_CAP_SEC
                && observed_span < COLD_START_CONTRAST_BYPASS
            {
                candidate = EnergyTier::Medium;
            }
            if candidate == self.current_tier {
                self.pending_tier = None;
            } else {
                let rising = candidate > self.current_tier;
                let same_direction = self.pending_tier.is_some_and(|pending| {
                    (rising && pending > self.current_tier)
                        || (!rising && pending < self.current_tier)
                });
                if same_direction {
                    self.pending_tier = Some(candidate);
                    let dwell = (now_sec - self.pending_since_sec).max(0.0) as f32;
                    let required = if rising {
                        cfg.attack_sec
                    } else {
                        cfg.release_sec
                    };
                    if dwell >= required {
                        self.current_tier = candidate;
                        self.pending_tier = None;
                    }
                } else {
                    self.pending_tier = Some(candidate);
                    self.pending_since_sec = now_sec;
                }
            }
        }

        let reading = EnergyReading {
            raw_energy,
            normalized_energy: self.normalized_smooth,
            onset_density,
            tier: self.current_tier,
            agc_floor,
            agc_ceiling,
            pulse_regularity: self.pulse_regularity_smooth,
            spectral_brightness: self.spectral_brightness_smooth,
            sub_sustain: self.sub_sustain_smooth,
            beatless_factor: self.beatless_smooth,
            drop_triggered,
        };
        self.last_reading = reading;
        reading
    }

    fn compute_style_features(&self) -> (f32, f32, f32) {
        // 1. Pulse regularity from consecutive inter-kick intervals in the rolling 16s window.
        let pulse_regularity = if self.kick_times_style_sec.len() < 5 {
            0.0
        } else {
            let mut sum = 0.0f64;
            let mut sum_sq = 0.0f64;
            let mut count = 0usize;
            let mut prev: Option<f64> = None;
            for &t in &self.kick_times_style_sec {
                if let Some(p) = prev {
                    let dt = t - p;
                    if (0.22..=1.50).contains(&dt) {
                        sum += dt;
                        sum_sq += dt * dt;
                        count += 1;
                    }
                }
                prev = Some(t);
            }
            if count < 4 {
                0.0
            } else {
                let n = count as f64;
                let mean = sum / n;
                let variance = (sum_sq / n - mean * mean).max(0.0);
                let cv = (variance.sqrt() / mean.max(1e-4)) as f32;
                let cv_score = (1.0 - (cv / 0.45)).clamp(0.0, 1.0);
                let span = (self.kick_times_style_sec.back().copied().unwrap_or(0.0)
                    - self.kick_times_style_sec.front().copied().unwrap_or(0.0))
                .max(4.0) as f32;
                let density_score = ((count as f32) / (span * 1.5)).clamp(0.0, 1.0);
                (cv_score * (0.35 + 0.65 * density_score)).clamp(0.0, 1.0)
            }
        };

        // 2. Spectral brightness & 3. Sub-bass sustain from rolling 16s (bass, high) history.
        if self.style_history.len() < 6 {
            return (pulse_regularity, 0.5, 0.0);
        }
        let mut bass_vals = Vec::with_capacity(self.style_history.len());
        let mut bass_sum = 0.0f32;
        let mut high_sum = 0.0f32;
        for &(_, b, h) in &self.style_history {
            bass_vals.push(b);
            bass_sum += b;
            high_sum += h;
        }
        let n = bass_vals.len() as f32;
        let mean_bass = bass_sum / n;
        let mean_high = high_sum / n;
        let brightness = ((mean_high / (mean_bass + mean_high + 0.05)) * 1.6).clamp(0.0, 1.0);

        bass_vals.sort_by(|a, b| a.total_cmp(b));
        let len = bass_vals.len();
        let p35 = bass_vals[(len as f32 * 0.35) as usize];
        let p90 = bass_vals[((len as f32 * 0.90) as usize).min(len - 1)];
        let bass_presence = (p90 / 0.20).clamp(0.0, 1.0);
        let sub_sustain = if p90 > 0.02 {
            ((p35 / p90) * bass_presence).clamp(0.0, 1.0)
        } else {
            0.0
        };

        (pulse_regularity, brightness, sub_sustain)
    }

    fn compute_agc_bounds(&self) -> (f32, f32, f32) {
        if self.agc_history.len() < 8 {
            let ceiling = self
                .slow_agc_ceiling
                .unwrap_or(BOOTSTRAP_AGC_CEILING)
                .max(BOOTSTRAP_AGC_CEILING);
            return (BOOTSTRAP_AGC_FLOOR, ceiling, 0.0);
        }
        let mut vals: Vec<f32> = self.agc_history.iter().map(|&(_, v)| v).collect();
        vals.sort_by(|a, b| a.total_cmp(b));
        let n = vals.len();
        let p10 = vals[(n as f32 * 0.10) as usize];
        let p88 = vals[((n as f32 * 0.88) as usize).min(n - 1)];
        let observed_span = (p88 - p10).max(0.0);

        let mut floor = self.slow_agc_floor.map_or(p10, |sf| p10.min(sf));
        let mut ceiling = self
            .slow_agc_ceiling
            .map_or(p88, |sc| p88.max(sc))
            .max(MIN_AGC_CEILING);

        if ceiling - floor < MIN_AGC_SPAN {
            // Expand symmetrically around the observed band so flat, heavily compressed
            // intros normalize near ~0.50 (Medium) instead of pinning to 1.0 (High).
            let half = (MIN_AGC_SPAN - (ceiling - floor)) * 0.5;
            floor = (floor - half).max(0.0);
            ceiling = (ceiling + half).max(floor + MIN_AGC_SPAN);
        }

        (floor, ceiling, observed_span)
    }

    fn classify_candidate_tier(
        &self,
        rms: f32,
        norm: f32,
        cfg: EnergyEstimatorConfig,
    ) -> EnergyTier {
        let half_h = cfg.hysteresis * 0.5;
        let silence_exit = (cfg.silence_threshold * 1.25).min(0.6);

        if self.current_tier == EnergyTier::Silence {
            if rms < silence_exit {
                return EnergyTier::Silence;
            }
        } else if rms < cfg.silence_threshold {
            return EnergyTier::Silence;
        }

        match self.current_tier {
            EnergyTier::Silence | EnergyTier::Low => {
                if norm >= cfg.med_to_high_threshold + half_h {
                    EnergyTier::High
                } else if norm >= cfg.low_to_med_threshold + half_h {
                    EnergyTier::Medium
                } else {
                    EnergyTier::Low
                }
            }
            EnergyTier::Medium => {
                if norm >= cfg.med_to_high_threshold + half_h {
                    EnergyTier::High
                } else if norm < cfg.low_to_med_threshold - half_h {
                    EnergyTier::Low
                } else {
                    EnergyTier::Medium
                }
            }
            EnergyTier::High => {
                if norm < cfg.low_to_med_threshold - half_h {
                    EnergyTier::Low
                } else if norm < cfg.med_to_high_threshold - half_h {
                    EnergyTier::Medium
                } else {
                    EnergyTier::High
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn estimator_promotes_fast_on_drops_and_releases_slowly_on_breakdowns() {
        let mut est = MusicEnergyEstimator::new();
        let cfg = EnergyEstimatorConfig {
            silence_threshold: 0.05,
            low_to_med_threshold: 0.35,
            med_to_high_threshold: 0.68,
            hysteresis: 0.06,
            attack_sec: 0.6,
            release_sec: 2.5,
            agc_window_sec: 20.0,
            style_adaptation: 0.45,
        };

        // 1. Silence stays Silence
        let mut t = 0.0;
        for _ in 0..30 {
            let r = est.update(0.01, 0.01, 0.01, false, false, t, cfg);
            assert_eq!(r.tier, EnergyTier::Silence);
            t += 0.05;
        }

        // 2. Low ambient intro enters Low quickly (< 1s)
        for _ in 0..30 {
            est.update(0.16, 0.10, 0.08, false, false, t, cfg);
            t += 0.05;
        }
        assert_eq!(est.current_tier(), EnergyTier::Low);

        // 3. Sudden High-energy drop promotes within ~1.2s
        let drop_start = t;
        for i in 0..40 {
            let hit = i % 3 == 0;
            est.update(0.75, 0.85, 0.65, hit, i % 6 == 0, t, cfg);
            t += 0.05;
        }
        assert_eq!(est.current_tier(), EnergyTier::High);
        assert!(t - drop_start <= 2.1);

        // 4. Brief 1.0s pause does NOT drop out of High (release_sec = 2.5s)
        for _ in 0..20 {
            est.update(0.14, 0.08, 0.06, false, false, t, cfg);
            t += 0.05;
        }
        assert_eq!(est.current_tier(), EnergyTier::High);

        // 5. Sustained 3.5s breakdown demotes cleanly out of High
        for _ in 0..70 {
            est.update(0.14, 0.08, 0.06, false, false, t, cfg);
            t += 0.05;
        }
        assert!(est.current_tier() <= EnergyTier::Low);

        // 6. Sustained true silence drops to Silence
        for _ in 0..80 {
            est.update(0.005, 0.0, 0.0, false, false, t, cfg);
            t += 0.05;
        }
        assert_eq!(est.current_tier(), EnergyTier::Silence);
    }

    #[test]
    fn agc_adapts_to_quiet_input_signal_without_boosting_silence() {
        let mut est = MusicEnergyEstimator::new();
        let cfg = EnergyEstimatorConfig::default();

        // Feed a quiet-gain mix alternating between verse (rms 0.14) and chorus (rms 0.34 + kicks)
        let mut t = 0.0;
        for _ in 0..100 {
            est.update(0.14, 0.10, 0.08, false, false, t, cfg);
            t += 0.05;
        }
        let verse_norm = est.last_reading().normalized_energy;

        for i in 0..100 {
            let kick = i % 4 == 0;
            est.update(0.36, 0.42, 0.30, kick, i % 8 == 0, t, cfg);
            t += 0.05;
        }
        let chorus_reading = est.last_reading();
        assert!(
            chorus_reading.normalized_energy > verse_norm + 0.35,
            "expected AGC to separate quiet verse ({verse_norm}) from chorus ({})",
            chorus_reading.normalized_energy
        );
        assert!(chorus_reading.tier >= EnergyTier::Medium);
    }

    #[test]
    fn steady_rhythmic_verse_stays_in_medium_even_after_a_loud_drop() {
        let mut est = MusicEnergyEstimator::new();
        let cfg = EnergyEstimatorConfig::default();
        let mut t = 0.0;

        // 1. Quiet beatless breakdown -> Low
        for _ in 0..40 {
            est.update(0.11, 0.08, 0.04, false, false, t, cfg);
            t += 0.05;
        }
        assert_eq!(est.current_tier(), EnergyTier::Low);

        // 2. Loud driving drop -> High
        for i in 0..80 {
            let kick = i % 9 == 0;
            let snare = i % 18 == 4;
            est.update(0.32, 0.48, 0.20, kick, snare, t, cfg);
            t += 0.05;
        }
        assert_eq!(est.current_tier(), EnergyTier::High);

        // 3. Drop pulls back into a steady 128 BPM verse (still rhythmic, moderate RMS).
        // After release_sec (~2.8s), it must settle in Medium — NOT collapse into Low.
        for i in 0..120 {
            let kick = i % 9 == 0;
            let snare = i % 18 == 4;
            est.update(0.18, 0.20, 0.08, kick, snare, t, cfg);
            t += 0.05;
        }
        let verse = est.last_reading();
        assert_eq!(
            verse.tier,
            EnergyTier::Medium,
            "expected steady rhythmic verse after drop to settle in Medium, got {:?} (norm={:.3}, floor={:.3}, ceil={:.3})",
            verse.tier,
            verse.normalized_energy,
            verse.agc_floor,
            verse.agc_ceiling
        );
    }

    #[test]
    fn oscillating_rising_candidates_do_not_reset_attack_dwell() {
        let mut est = MusicEnergyEstimator::new();
        let cfg = EnergyEstimatorConfig {
            silence_threshold: 0.05,
            low_to_med_threshold: 0.26,
            med_to_high_threshold: 0.70,
            hysteresis: 0.04,
            attack_sec: 0.6,
            release_sec: 2.5,
            agc_window_sec: 18.0,
            style_adaptation: 0.45,
        };
        let mut t = 0.0;

        // Prime AGC with quiet low floor and high peak so Medium & High sit distinctly inside [0, 1]
        for _ in 0..40 {
            est.update(0.10, 0.08, 0.04, false, false, t, cfg);
            t += 0.05;
        }
        assert_eq!(est.current_tier(), EnergyTier::Low);

        // Now oscillate every 0.25s between Medium-band and High-band inputs (< attack_sec = 0.6s per phase).
        // Directional dwell must accumulate across Medium/High and promote out of Low within ~1.2s.
        let rise_start = t;
        for step in 0..30 {
            let high_phase = (step / 5) % 2 == 1;
            if high_phase {
                est.update(0.65, 0.75, 0.55, step % 2 == 0, step % 4 == 0, t, cfg);
            } else {
                est.update(0.24, 0.24, 0.14, step % 5 == 0, false, t, cfg);
            }
            t += 0.05;
        }
        assert!(
            est.current_tier() >= EnergyTier::Medium,
            "expected rising Medium/High oscillation to promote out of Low within {:.2}s, stayed {:?}",
            t - rise_start,
            est.current_tier()
        );
    }

    #[test]
    fn rolling_style_vector_separates_driving_4_4_from_syncopated_sub_groove() {
        let cfg = EnergyEstimatorConfig::default();

        // 1. Steady 128 BPM 4/4 techno: regular punchy kicks (dt = 0.45s), bright highs, low bass sustain between kicks
        let mut techno = MusicEnergyEstimator::new();
        let mut t = 0.0;
        for step in 0..320 {
            let is_kick = step % 9 == 0; // every 0.45s
            let bass = if is_kick { 0.72 } else { 0.12 };
            techno.update(0.28, bass, 0.42, is_kick, step % 18 == 4, t, cfg);
            t += 0.05;
        }
        let tr = techno.last_reading();

        // 2. Syncopated hip-hop / trap: irregular kick spacing, sustained 808 sub-bass, darker highs
        let mut hiphop = MusicEnergyEstimator::new();
        let kick_steps = [0usize, 7, 21, 28, 45, 52, 69, 76];
        let mut t2 = 0.0;
        for step in 0..320 {
            let phase = step % 80;
            let is_kick = kick_steps.contains(&phase);
            let bass = if is_kick { 0.62 } else { 0.48 }; // sustained 808 body
            hiphop.update(0.28, bass, 0.09, is_kick, phase % 20 == 10, t2, cfg);
            t2 += 0.05;
        }
        let hr = hiphop.last_reading();

        assert!(
            tr.pulse_regularity > 0.70 && hr.pulse_regularity < 0.40,
            "expected 4/4 regularity ({:.2}) >> syncopated ({:.2})",
            tr.pulse_regularity,
            hr.pulse_regularity
        );
        assert!(
            tr.spectral_brightness > hr.spectral_brightness + 0.25,
            "expected techno brightness ({:.2}) > hip-hop ({:.2})",
            tr.spectral_brightness,
            hr.spectral_brightness
        );
        assert!(
            hr.sub_sustain > 0.60 && tr.sub_sustain < 0.30,
            "expected hip-hop sub sustain ({:.2}) >> punchy techno ({:.2})",
            hr.sub_sustain,
            tr.sub_sustain
        );
    }

    #[test]
    fn compressed_hardstyle_intro_stays_medium_and_promotes_on_actual_drop() {
        let mut est = MusicEnergyEstimator::new();
        let cfg = EnergyEstimatorConfig::default();
        let mut t = 0.0;

        // 1. Silence before track starts
        for _ in 0..30 {
            let r = est.update(0.01, 0.01, 0.01, false, false, t, cfg);
            assert_eq!(r.tier, EnergyTier::Silence);
            t += 0.05;
        }

        // 2. Loud, heavily compressed hardstyle intro (10s) — must NOT jump to High
        for step in 0..200 {
            let kick = step % 8 == 0; // 150 BPM (0.40s)
            let r = est.update(0.55, 0.48, 0.45, kick, false, t, cfg);
            assert!(
                r.tier <= EnergyTier::Medium,
                "hardstyle intro falsely hit High at t={t:.2}s (norm={:.3}, floor={:.3}, ceil={:.3})",
                r.normalized_energy,
                r.agc_floor,
                r.agc_ceiling
            );
            t += 0.05;
        }
        assert_eq!(est.current_tier(), EnergyTier::Medium);

        // 3. Actual hardstyle drop hits -> promotes to High quickly and holds for 24s (> 18s AGC window)
        let drop_start = t;
        let mut hit_high_at: Option<f64> = None;
        for step in 0..480 {
            let kick = step % 8 == 0;
            let snare = step % 16 == 4;
            let r = est.update(0.80, 0.90, 0.75, kick, snare, t, cfg);
            if hit_high_at.is_none() && r.tier == EnergyTier::High {
                hit_high_at = Some(t - drop_start);
            }
            t += 0.05;
        }
        let latency = hit_high_at.expect("expected hardstyle drop to promote to High");
        assert!(
            latency <= 1.8,
            "expected drop to promote within 1.8s, took {latency:.2}s"
        );
        assert_eq!(
            est.current_tier(),
            EnergyTier::High,
            "expected sustained 24s drop to stay High via slow AGC floor memory"
        );
    }

    #[test]
    fn new_compressed_track_after_silence_does_not_immediately_spike_high() {
        let mut est = MusicEnergyEstimator::new();
        let cfg = EnergyEstimatorConfig::default();
        let mut t = 0.0;

        // Track 1: quiet breakdown then loud drop
        for _ in 0..40 {
            est.update(0.10, 0.08, 0.05, false, false, t, cfg);
            t += 0.05;
        }
        for step in 0..100 {
            est.update(0.78, 0.85, 0.70, step % 8 == 0, step % 16 == 4, t, cfg);
            t += 0.05;
        }
        assert_eq!(est.current_tier(), EnergyTier::High);

        // Gap of silence between tracks (5s) -> drops to Silence
        for _ in 0..100 {
            est.update(0.005, 0.0, 0.0, false, false, t, cfg);
            t += 0.05;
        }
        assert_eq!(est.current_tier(), EnergyTier::Silence);

        // Track 2 starts immediately with a loud compressed intro (8s) -> must stay <= Medium
        for step in 0..160 {
            let r = est.update(0.56, 0.46, 0.42, step % 8 == 0, false, t, cfg);
            assert!(
                r.tier <= EnergyTier::Medium,
                "track 2 intro falsely hit High at t={t:.2}s (norm={:.3}, floor={:.3}, ceil={:.3})",
                r.normalized_energy,
                r.agc_floor,
                r.agc_ceiling
            );
            t += 0.05;
        }
    }

    #[test]
    fn beatless_orchestral_swell_promotes_without_kicks() {
        let mut est = MusicEnergyEstimator::new();
        let cfg = EnergyEstimatorConfig {
            attack_sec: 0.4,
            release_sec: 1.5,
            ..EnergyEstimatorConfig::default()
        };
        let mut t = 0.0;
        // Soft ambient intro (no kicks, no snares, low tempo confidence, moderate mid)
        for _ in 0..80 {
            est.update_with_context(0.14, 0.04, 0.16, 0.08, false, false, 0.05, t, cfg);
            t += 0.05;
        }
        assert!(est.current_tier() >= EnergyTier::Low);

        // Orchestral brass/strings crescendo (rising RMS + mid_energy, zero percussion)
        let mut last = EnergyReading::default();
        for _ in 0..80 {
            last = est.update_with_context(0.76, 0.12, 0.85, 0.42, false, false, 0.05, t, cfg);
            t += 0.05;
        }
        assert!(
            last.beatless_factor > 0.70,
            "expected high beatless_factor without drums, got {}",
            last.beatless_factor
        );
        assert_eq!(
            last.tier,
            EnergyTier::High,
            "beatless orchestral swell must still promote to High (norm={:.3})",
            last.normalized_energy
        );
    }

    #[test]
    fn instant_bass_drop_bypasses_attack_dwell_on_single_tick() {
        let mut est = MusicEnergyEstimator::new();
        let cfg = EnergyEstimatorConfig {
            attack_sec: 1.5,
            ..EnergyEstimatorConfig::default()
        };
        let mut t = 0.0;
        // 3.0s quiet breakdown/build above 1.2s active audio floor
        for _ in 0..60 {
            est.update_with_context(0.14, 0.10, 0.12, 0.15, false, false, 0.6, t, cfg);
            t += 0.05;
        }
        assert_eq!(est.current_tier(), EnergyTier::Low);

        // Single explosive drop frame (<50ms) -> immediate promotion to High despite 1.5s attack_sec
        let r = est.update_with_context(0.88, 0.92, 0.60, 0.65, true, false, 0.85, t, cfg);
        assert!(r.drop_triggered, "expected instant drop_triggered flag");
        assert_eq!(
            r.tier,
            EnergyTier::High,
            "expected immediate High promotion on drop tick"
        );
    }
}
