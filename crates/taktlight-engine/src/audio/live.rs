use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use arc_swap::ArcSwap;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::{Deserialize, Serialize};

use super::energy::EnergyTier;
use super::{build_hann_window, fft_in_place, Complex, FFT_SIZE};

const LIVE_HOP_SAMPLES: usize = 256;
const LOW_DECIMATION_FACTOR: usize = 4;
const AA_TAPS: [f32; 7] = [0.04, 0.11, 0.21, 0.28, 0.21, 0.11, 0.04];
const FLUX_HISTORY_LEN: usize = 220; // ~1.17s at 48 kHz / 256 hop
const DBFS_WINDOW_SEC: f64 = 12.0;
const DBFS_SAMPLE_INTERVAL_SEC: f64 = 0.1;
const TEMPOGRAM_WINDOW_SEC: f64 = 5.5;
const TEMPOGRAM_RECENCY_TAU_SEC: f64 = 3.2;
const TEMPOGRAM_UPDATE_INTERVAL_SEC: f64 = 0.25;
const MIN_DETECT_BPM: f64 = 55.0;
const MAX_DETECT_BPM: f64 = 230.0;

/// Minimum `tempo_confidence` required to consider BPM locked and drive the PLL beat clock.
pub const TEMPO_LOCK_CONFIDENCE: f32 = 0.30;
/// Number of log-spaced real-time FFT spectrum display bands streamed to the Live console.
pub const SPECTRUM_BANDS: usize = 24;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioInputDeviceInfo {
    pub name: String,
    pub is_loopback: bool,
    pub is_default: bool,
}

fn default_true() -> bool {
    true
}

fn default_reaction_speed() -> f32 {
    0.35
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LiveAudioConfig {
    pub enabled: bool,
    pub device_name: Option<String>,
    pub loopback: bool,
    pub gain: f32,
    #[serde(default = "default_true")]
    pub auto_gain: bool,
    pub sensitivity: f32,
    #[serde(default = "default_reaction_speed")]
    pub reaction_speed: f32,
    pub beat_sync_enabled: bool,
    pub kick_flash_enabled: bool,
    pub dimmer_mod_depth: f32,
    pub fx_speed_mod_depth: f32,
    #[serde(default)]
    pub phase_offset_ms: f32,
}

impl Default for LiveAudioConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            device_name: None,
            loopback: false,
            gain: 1.0,
            auto_gain: true,
            sensitivity: 0.55,
            reaction_speed: default_reaction_speed(),
            beat_sync_enabled: false,
            kick_flash_enabled: false,
            dimmer_mod_depth: 0.0,
            fx_speed_mod_depth: 0.0,
            phase_offset_ms: 0.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
pub struct LiveAudioMetrics {
    pub rms_level: f32,
    pub peak_level: f32,
    pub bass_energy: f32,
    #[serde(default)]
    pub mid_energy: f32,
    pub high_energy: f32,
    pub kick_triggered: bool,
    pub snare_triggered: bool,
    pub kick_pulse: f32,
    pub snare_pulse: f32,
    pub estimated_bpm: Option<f32>,
    #[serde(default)]
    pub tempo_confidence: f32,
    #[serde(default)]
    pub beat_phase: f32,
    #[serde(default)]
    pub bar_beat_index: u8,
    #[serde(default)]
    pub downbeat_confidence: f32,
    #[serde(default)]
    pub raw_energy: f32,
    #[serde(default)]
    pub normalized_energy: f32,
    #[serde(default)]
    pub onset_density: f32,
    #[serde(default)]
    pub energy_tier: EnergyTier,
    #[serde(default)]
    pub pulse_regularity: f32,
    #[serde(default)]
    pub spectral_brightness: f32,
    #[serde(default)]
    pub sub_sustain: f32,
    #[serde(default)]
    pub spectrum_bands: [f32; SPECTRUM_BANDS],
}

#[inline]
fn soft_knee_limit(x: f32) -> f32 {
    if !x.is_finite() {
        return 0.0;
    }
    let a = x.abs();
    if a <= 0.75 {
        x
    } else {
        let limited = 0.75 + 0.25 * ((a - 0.75) / 0.25).tanh();
        x.signum() * limited
    }
}

/// Real-time multi-rate 4-band FFT / log-spectral-flux transient detector,
/// tempogram autocorrelation BPM/phase tracker, and pre-FFT auto-gain analyzer.
pub struct LiveAudioAnalyzer {
    sample_rate: u32,
    window: [f32; FFT_SIZE],
    ring: [f32; FFT_SIZE],
    ring_pos: usize,
    samples_since_hop: usize,
    aa_hist: [f32; 7],
    aa_phase: usize,
    low_ring: [f32; FFT_SIZE],
    low_ring_pos: usize,
    low_prev_log_mags: [f32; FFT_SIZE / 2],
    prev_log_mags: [f32; FFT_SIZE / 2],
    low_flux_hist: VecDeque<f32>,
    mid_flux_hist: VecDeque<f32>,
    high_flux_hist: VecDeque<f32>,
    low_flux_ema: f32,
    mid_flux_ema: f32,
    high_flux_ema: f32,
    flux_scratch: Vec<f32>,
    last_kick_sec: f64,
    last_snare_sec: f64,
    onset_env: VecDeque<f32>,
    low_onset_env: VecDeque<f32>,
    onset_hop_parity: bool,
    onset_accum: f32,
    low_onset_accum: f32,
    last_tempogram_sec: f64,
    rms_smooth: f32,
    kick_pulse: f32,
    snare_pulse: f32,
    bass_energy: f32,
    mid_energy: f32,
    high_energy: f32,
    spectrum_bands: [f32; SPECTRUM_BANDS],
    estimated_bpm: Option<f32>,
    tempo_confidence: f32,
    beat_phase: f32,
    dbfs_hist: VecDeque<(f64, f32)>,
    last_dbfs_sample_sec: f64,
    auto_gain_mult: f32,
    active_gain_sec: f64,
    phase_offset_ms: f32,
    tempo_was_locked: bool,
    prev_locked_bpm: Option<f32>,
    pending_bpm: Option<f32>,
    pending_bpm_hits: u8,
    silence_duration_sec: f64,
    internal_beat_count: u64,
    bar_kick_energy: [f32; 4],
    bar_snare_energy: [f32; 4],
    bar_harmonic_flux: [f32; 4],
    bar_high_accent: [f32; 4],
    bar_beats_observed: u32,
    estimated_downbeat_slot: usize,
    downbeat_locked: bool,
    pending_downbeat_slot: Option<usize>,
    pending_downbeat_bars: u32,
    downbeat_confidence: f32,
}

impl LiveAudioAnalyzer {
    pub fn new(sample_rate: u32) -> Self {
        Self {
            sample_rate: sample_rate.max(8_000),
            window: build_hann_window(),
            ring: [0.0; FFT_SIZE],
            ring_pos: 0,
            samples_since_hop: 0,
            aa_hist: [0.0; 7],
            aa_phase: 0,
            low_ring: [0.0; FFT_SIZE],
            low_ring_pos: 0,
            low_prev_log_mags: [0.0; FFT_SIZE / 2],
            prev_log_mags: [0.0; FFT_SIZE / 2],
            low_flux_hist: VecDeque::with_capacity(FLUX_HISTORY_LEN + 1),
            mid_flux_hist: VecDeque::with_capacity(FLUX_HISTORY_LEN + 1),
            high_flux_hist: VecDeque::with_capacity(FLUX_HISTORY_LEN + 1),
            low_flux_ema: 0.0,
            mid_flux_ema: 0.0,
            high_flux_ema: 0.0,
            flux_scratch: Vec::with_capacity(FLUX_HISTORY_LEN + 1),
            last_kick_sec: -10.0,
            last_snare_sec: -10.0,
            onset_env: VecDeque::with_capacity(700),
            low_onset_env: VecDeque::with_capacity(700),
            onset_hop_parity: false,
            onset_accum: 0.0,
            low_onset_accum: 0.0,
            last_tempogram_sec: -10.0,
            rms_smooth: 0.0,
            kick_pulse: 0.0,
            snare_pulse: 0.0,
            bass_energy: 0.0,
            mid_energy: 0.0,
            high_energy: 0.0,
            spectrum_bands: [0.0; SPECTRUM_BANDS],
            estimated_bpm: None,
            tempo_confidence: 0.0,
            beat_phase: 0.0,
            dbfs_hist: VecDeque::with_capacity(128),
            last_dbfs_sample_sec: -10.0,
            auto_gain_mult: 1.0,
            active_gain_sec: 0.0,
            phase_offset_ms: 0.0,
            tempo_was_locked: false,
            prev_locked_bpm: None,
            pending_bpm: None,
            pending_bpm_hits: 0,
            silence_duration_sec: 0.0,
            internal_beat_count: 0,
            bar_kick_energy: [0.0; 4],
            bar_snare_energy: [0.0; 4],
            bar_harmonic_flux: [0.0; 4],
            bar_high_accent: [0.0; 4],
            bar_beats_observed: 0,
            estimated_downbeat_slot: 0,
            downbeat_locked: false,
            pending_downbeat_slot: None,
            pending_downbeat_bars: 0,
            downbeat_confidence: 0.0,
        }
    }

    pub fn set_phase_offset_ms(&mut self, offset_ms: f32) {
        self.phase_offset_ms = if offset_ms.is_finite() {
            offset_ms.clamp(-150.0, 150.0)
        } else {
            0.0
        };
    }

    /// Fixed DSP group delay of the multi-rate FFT onset envelope (in seconds).
    pub fn dsp_group_delay_sec(&self) -> f64 {
        let sr = self.sample_rate as f64;
        let full_half_win = (FFT_SIZE as f64 * 0.5) / sr;
        let low_half_win = (FFT_SIZE as f64 * (LOW_DECIMATION_FACTOR as f64) * 0.5) / sr;
        0.50 * low_half_win + 0.50 * full_half_win + (LIVE_HOP_SAMPLES as f64) / sr
    }

    fn reset_downbeat_tracker(&mut self) {
        self.bar_kick_energy = [0.0; 4];
        self.bar_snare_energy = [0.0; 4];
        self.bar_harmonic_flux = [0.0; 4];
        self.bar_high_accent = [0.0; 4];
        self.bar_beats_observed = 0;
        self.estimated_downbeat_slot = 0;
        self.downbeat_locked = false;
        self.pending_downbeat_slot = None;
        self.pending_downbeat_bars = 0;
        self.downbeat_confidence = 0.0;
    }

    fn compensated_beat_phase_and_bar_slot(&self) -> (f32, u8) {
        let Some(bpm) = self.estimated_bpm else {
            let slot = ((self.internal_beat_count as i64) - (self.estimated_downbeat_slot as i64))
                .rem_euclid(4) as u8;
            return (self.beat_phase, slot);
        };
        let total_lead_sec = self.dsp_group_delay_sec() + (self.phase_offset_ms as f64) / 1000.0;
        let lead_beats = total_lead_sec * ((bpm as f64) / 60.0);
        let total = (self.beat_phase as f64) + lead_beats;
        let beat_carry = total.floor() as i64;
        let phase = total.rem_euclid(1.0) as f32;
        let comp_beat = (self.internal_beat_count as i64) + beat_carry;
        let slot = (comp_beat - (self.estimated_downbeat_slot as i64)).rem_euclid(4) as u8;
        (phase, slot)
    }

    pub fn set_sample_rate(&mut self, sample_rate: u32) {
        let clamped = sample_rate.max(8_000);
        if self.sample_rate != clamped {
            self.sample_rate = clamped;
            self.low_prev_log_mags.fill(0.0);
            self.prev_log_mags.fill(0.0);
            self.low_flux_hist.clear();
            self.mid_flux_hist.clear();
            self.high_flux_hist.clear();
            self.low_flux_ema = 0.0;
            self.mid_flux_ema = 0.0;
            self.high_flux_ema = 0.0;
            self.onset_env.clear();
            self.low_onset_env.clear();
            self.onset_hop_parity = false;
            self.onset_accum = 0.0;
            self.low_onset_accum = 0.0;
            self.pending_bpm = None;
            self.pending_bpm_hits = 0;
            self.aa_hist.fill(0.0);
            self.aa_phase = 0;
        }
    }

    /// Processes a chunk of mono float PCM samples and returns updated live audio metrics.
    pub fn process_samples(
        &mut self,
        mono_samples: &[f32],
        gain: f32,
        sensitivity: f32,
        now_sec: f64,
    ) -> LiveAudioMetrics {
        self.process_samples_ex(mono_samples, gain, false, sensitivity, 0.35, now_sec)
    }

    /// Processes a chunk of mono float PCM samples with configurable `reaction_speed` (`0.05..=1.0`).
    /// Lower `reaction_speed` produces slower RMS smoothing, longer transient cooldowns, and steadier BPM.
    pub fn process_samples_with_speed(
        &mut self,
        mono_samples: &[f32],
        gain: f32,
        sensitivity: f32,
        reaction_speed: f32,
        now_sec: f64,
    ) -> LiveAudioMetrics {
        self.process_samples_ex(
            mono_samples,
            gain,
            false,
            sensitivity,
            reaction_speed,
            now_sec,
        )
    }

    /// Synthesizes a silent frame tick so the analyzer and downstream Energy Auto-Pilot decay cleanly
    /// when WASAPI loopback stops invoking callbacks during silence.
    pub fn process_silence_tick(
        &mut self,
        duration_sec: f64,
        cfg: &LiveAudioConfig,
        now_sec: f64,
    ) -> LiveAudioMetrics {
        self.set_phase_offset_ms(cfg.phase_offset_ms);
        let n = ((self.sample_rate as f64) * duration_sec.max(0.005))
            .round()
            .clamp(256.0, 4096.0) as usize;
        let zeros = vec![0.0f32; n];
        self.process_samples_ex(
            &zeros,
            cfg.gain,
            cfg.auto_gain,
            cfg.sensitivity,
            cfg.reaction_speed,
            now_sec,
        )
    }

    /// Processes a chunk of mono float PCM samples with optional pre-FFT auto-gain normalization.
    pub fn process_samples_ex(
        &mut self,
        mono_samples: &[f32],
        gain: f32,
        auto_gain: bool,
        sensitivity: f32,
        reaction_speed: f32,
        now_sec: f64,
    ) -> LiveAudioMetrics {
        if mono_samples.is_empty() {
            let (comp_phase, bar_slot) = self.compensated_beat_phase_and_bar_slot();
            return LiveAudioMetrics {
                rms_level: self.rms_smooth,
                peak_level: self.rms_smooth,
                bass_energy: self.bass_energy,
                mid_energy: self.mid_energy,
                high_energy: self.high_energy,
                kick_triggered: false,
                snare_triggered: false,
                kick_pulse: self.kick_pulse,
                snare_pulse: self.snare_pulse,
                estimated_bpm: self.estimated_bpm,
                tempo_confidence: self.tempo_confidence,
                beat_phase: comp_phase,
                bar_beat_index: bar_slot,
                downbeat_confidence: self.downbeat_confidence,
                spectrum_bands: self.spectrum_bands,
                ..Default::default()
            };
        }

        let sr = self.sample_rate as f64;
        let chunk_dur = (mono_samples.len() as f64) / sr;
        let start_sec = (now_sec - chunk_dur).max(0.0);

        let raw_sum_sq: f32 = mono_samples
            .iter()
            .map(|&x| {
                let s = if x.is_finite() {
                    x.clamp(-1e6, 1e6)
                } else {
                    0.0
                };
                s * s
            })
            .sum();
        let raw_chunk_rms = (raw_sum_sq / (mono_samples.len() as f32)).sqrt();
        let raw_chunk_rms = if raw_chunk_rms.is_finite() {
            raw_chunk_rms
        } else {
            0.0
        };
        let raw_db = (20.0 * raw_chunk_rms.max(1e-6).log10()).clamp(-90.0, 0.0);

        while let Some(&(ts, _)) = self.dbfs_hist.front() {
            if now_sec - ts > DBFS_WINDOW_SEC || now_sec < ts {
                self.dbfs_hist.pop_front();
            } else {
                break;
            }
        }
        if raw_chunk_rms > 1e-4 && (now_sec - self.last_dbfs_sample_sec) >= DBFS_SAMPLE_INTERVAL_SEC
        {
            if self.dbfs_hist.len() >= 128 {
                self.dbfs_hist.pop_front();
            }
            self.dbfs_hist.push_back((now_sec, raw_db));
            self.last_dbfs_sample_sec = now_sec;
        }

        let (p05_db, p95_db) = if self.dbfs_hist.len() >= 4 {
            let mut vals: Vec<f32> = self.dbfs_hist.iter().map(|&(_, d)| d).collect();
            vals.sort_by(|a, b| a.total_cmp(b));
            let n = vals.len();
            let p05 = vals[((n as f32 * 0.05) as usize).min(n - 1)];
            let p95 = vals[((n as f32 * 0.95) as usize).min(n - 1)];
            (p05, p95)
        } else {
            (-70.0, raw_db)
        };

        let noise_floor_lin = if p05_db < -42.0 {
            10.0f32.powf(p05_db / 20.0)
        } else {
            0.001
        };

        if auto_gain {
            if raw_chunk_rms > (noise_floor_lin * 1.5).max(0.003) {
                let crest_lin = if self.dbfs_hist.len() >= 4 {
                    10.0f32.powf(p95_db / 20.0).max(raw_chunk_rms)
                } else {
                    raw_chunk_rms
                };
                let desired_gain = (0.32 / crest_lin.max(0.003)).clamp(0.1, 16.0);
                let tau = if desired_gain < self.auto_gain_mult {
                    0.15
                } else if self.active_gain_sec < 2.0 {
                    0.25
                } else {
                    0.80
                };
                let g_alpha = (1.0 - (-chunk_dur / tau).exp()) as f32;
                self.auto_gain_mult = (self.auto_gain_mult
                    + g_alpha * (desired_gain - self.auto_gain_mult))
                    .clamp(0.1, 16.0);
                self.active_gain_sec += chunk_dur;
            } else {
                let decay_alpha = (1.0 - (-chunk_dur / 15.0).exp()) as f32;
                self.auto_gain_mult = (self.auto_gain_mult
                    + decay_alpha * (1.0 - self.auto_gain_mult))
                    .clamp(0.1, 16.0);
                if raw_chunk_rms < 1e-4 {
                    self.active_gain_sec = 0.0;
                }
            }
        }

        let silence_gate = (noise_floor_lin * 1.5).max(0.0015);
        if raw_chunk_rms < 0.0015 || (self.rms_smooth < 0.015 && raw_chunk_rms < silence_gate) {
            self.silence_duration_sec += chunk_dur;
            if self.silence_duration_sec >= 1.5 {
                self.reset_downbeat_tracker();
                self.tempo_was_locked = false;
                self.prev_locked_bpm = None;
                self.estimated_bpm = None;
                self.tempo_confidence = 0.0;
                self.pending_bpm = None;
                self.pending_bpm_hits = 0;
                self.onset_env.clear();
                self.low_onset_env.clear();
            }
        } else {
            self.silence_duration_sec = 0.0;
        }

        let manual_gain = if gain.is_finite() {
            gain.clamp(0.05, 8.0)
        } else {
            1.0
        };
        let eff_gain = if auto_gain {
            (self.auto_gain_mult * manual_gain).clamp(0.1, 16.0)
        } else {
            manual_gain
        };
        let sens = if sensitivity.is_finite() {
            sensitivity.clamp(0.0, 1.0)
        } else {
            0.55
        };
        let speed = if reaction_speed.is_finite() {
            reaction_speed.clamp(0.05, 1.0)
        } else {
            0.35
        };
        let mut sum_sq = 0.0f32;
        let mut peak = 0.0f32;
        let mut kick_triggered = false;
        let mut snare_triggered = false;

        for (i, &raw) in mono_samples.iter().enumerate() {
            let raw = if raw.is_finite() { raw } else { 0.0 };
            let s = soft_knee_limit(raw * eff_gain);
            sum_sq += s * s;
            let abs_s = s.abs();
            if abs_s > peak {
                peak = abs_s;
            }

            self.ring[self.ring_pos] = s;
            self.ring_pos = (self.ring_pos + 1) % FFT_SIZE;

            self.aa_hist.copy_within(1.., 0);
            self.aa_hist[6] = s;
            self.aa_phase += 1;
            if self.aa_phase >= LOW_DECIMATION_FACTOR {
                self.aa_phase = 0;
                let mut decimated = 0.0f32;
                for (t, h) in AA_TAPS.iter().zip(self.aa_hist.iter()) {
                    decimated += t * h;
                }
                self.low_ring[self.low_ring_pos] = decimated;
                self.low_ring_pos = (self.low_ring_pos + 1) % FFT_SIZE;
            }

            self.samples_since_hop += 1;

            if self.samples_since_hop >= LIVE_HOP_SAMPLES {
                self.samples_since_hop = 0;
                let hop_t = start_sec + ((i + 1) as f64) / sr;
                let (k_hit, s_hit) = self.evaluate_fft_hop(sens, speed, hop_t);
                if k_hit {
                    kick_triggered = true;
                }
                if s_hit {
                    snare_triggered = true;
                }
            }
        }

        let rms_raw = (sum_sq / (mono_samples.len() as f32))
            .sqrt()
            .clamp(0.0, 1.0);
        // dt-invariant exponential RMS smoothing decoupled from chunk size and sample rate
        let tau_attack = (0.11 - (speed as f64) * 0.095).clamp(0.012, 0.14);
        let tau_release = (0.30 - (speed as f64) * 0.255).clamp(0.035, 0.35);
        let tau_rms = if rms_raw > self.rms_smooth {
            tau_attack
        } else {
            tau_release
        };
        let alpha = (1.0 - (-chunk_dur / tau_rms).exp()).clamp(0.0, 1.0) as f32;
        self.rms_smooth += alpha * (rms_raw - self.rms_smooth);

        // Smooth exponential decay on kick/snare visual/flash pulses scaled by reaction_speed
        let decay_rate = 3.0 + speed * 9.0; // 3.45/s (slow glow) .. 12/s (snappy)
        let decay = (-chunk_dur as f32 * decay_rate).exp().clamp(0.0, 1.0);
        self.kick_pulse = if kick_triggered {
            1.0
        } else {
            (self.kick_pulse * decay).clamp(0.0, 1.0)
        };
        self.snare_pulse = if snare_triggered {
            1.0
        } else {
            (self.snare_pulse * decay).clamp(0.0, 1.0)
        };

        let rms_clamped = self.rms_smooth.clamp(0.0, 1.0);
        let bass_clamped = self.bass_energy.clamp(0.0, 1.0);
        let mid_clamped = self.mid_energy.clamp(0.0, 1.0);
        let high_clamped = self.high_energy.clamp(0.0, 1.0);
        let (comp_phase, bar_slot) = self.compensated_beat_phase_and_bar_slot();

        LiveAudioMetrics {
            rms_level: rms_clamped,
            peak_level: peak.clamp(0.0, 1.0),
            bass_energy: bass_clamped,
            mid_energy: mid_clamped,
            high_energy: high_clamped,
            kick_triggered,
            snare_triggered,
            kick_pulse: self.kick_pulse,
            snare_pulse: self.snare_pulse,
            estimated_bpm: self.estimated_bpm,
            tempo_confidence: self.tempo_confidence,
            beat_phase: comp_phase,
            bar_beat_index: bar_slot,
            downbeat_confidence: self.downbeat_confidence,
            spectrum_bands: self.spectrum_bands,
            ..Default::default()
        }
    }

    fn evaluate_fft_hop(
        &mut self,
        sensitivity: f32,
        reaction_speed: f32,
        hop_t_sec: f64,
    ) -> (bool, bool) {
        if hop_t_sec < self.last_tempogram_sec {
            self.last_tempogram_sec = -10.0;
            self.last_kick_sec = -10.0;
            self.last_snare_sec = -10.0;
            self.onset_env.clear();
            self.low_onset_env.clear();
        }

        // 1. Decimated 4:1 Low-Band FFT (~11.7 Hz/bin at 48 kHz) for crisp 30-130 Hz sub/kick separation
        let mut low_buf = [Complex { re: 0.0, im: 0.0 }; FFT_SIZE];
        for n in 0..FFT_SIZE {
            let idx = (self.low_ring_pos + n) % FFT_SIZE;
            low_buf[n] = Complex {
                re: self.low_ring[idx] * self.window[n],
                im: 0.0,
            };
        }
        fft_in_place(&mut low_buf);

        let low_sr = (self.sample_rate as f32) / (LOW_DECIMATION_FACTOR as f32);
        let low_hz_per_bin = low_sr / (FFT_SIZE as f32);
        let sub_lo = ((30.0 / low_hz_per_bin).floor() as usize).clamp(1, FFT_SIZE / 2 - 2);
        let sub_hi = ((130.0 / low_hz_per_bin).ceil() as usize).clamp(sub_lo + 1, FFT_SIZE / 2 - 1);

        let mut low_flux_sum = 0.0f32;
        let mut low_mag_sum = 0.0f32;
        let norm_scale = FFT_SIZE as f32 * 0.25;
        for bin in sub_lo..=sub_hi {
            let mag = (low_buf[bin].re * low_buf[bin].re + low_buf[bin].im * low_buf[bin].im)
                .sqrt()
                / norm_scale;
            let log_mag = (1.0 + 12.0 * mag).ln();
            let diff = (log_mag - self.low_prev_log_mags[bin]).max(0.0);
            self.low_prev_log_mags[bin] = log_mag;
            low_flux_sum += diff;
            low_mag_sum += mag;
        }
        let low_bins = (sub_hi - sub_lo + 1) as f32;
        let low_flux = low_flux_sum / low_bins.sqrt();

        // 2. Full-Rate FFT for Low-Mid (130-500 Hz), Mid/Harmonic (500-2500 Hz), and High (2500-12000 Hz)
        let mut buf = [Complex { re: 0.0, im: 0.0 }; FFT_SIZE];
        for n in 0..FFT_SIZE {
            let idx = (self.ring_pos + n) % FFT_SIZE;
            buf[n] = Complex {
                re: self.ring[idx] * self.window[n],
                im: 0.0,
            };
        }
        fft_in_place(&mut buf);

        let hz_per_bin = (self.sample_rate as f32) / (FFT_SIZE as f32);
        let lm_lo = ((130.0 / hz_per_bin).floor() as usize).clamp(1, FFT_SIZE / 2 - 4);
        let lm_hi = ((500.0 / hz_per_bin).ceil() as usize).clamp(lm_lo + 1, FFT_SIZE / 2 - 3);
        let mid_lo = ((500.0 / hz_per_bin).floor() as usize).clamp(lm_hi, FFT_SIZE / 2 - 3);
        let mid_hi = ((2500.0 / hz_per_bin).ceil() as usize).clamp(mid_lo + 1, FFT_SIZE / 2 - 2);
        let snare_lo = ((1800.0 / hz_per_bin).floor() as usize).clamp(1, FFT_SIZE / 2 - 2);
        let hi_lo = ((2500.0 / hz_per_bin).floor() as usize).clamp(mid_hi, FFT_SIZE / 2 - 2);
        let hi_hi = ((12000.0 / hz_per_bin).ceil() as usize).clamp(hi_lo + 1, FFT_SIZE / 2 - 1);

        let mut lm_mag_sum = 0.0f32;
        let mut mid_mag_sum = 0.0f32;
        let mut mid_flux_sum = 0.0f32;
        let mut hi_mag_sum = 0.0f32;
        let mut snare_flux_sum = 0.0f32;

        for bin in 1..(FFT_SIZE / 2) {
            let mag = (buf[bin].re * buf[bin].re + buf[bin].im * buf[bin].im).sqrt() / norm_scale;
            let log_mag = (1.0 + 12.0 * mag).ln();
            let diff = (log_mag - self.prev_log_mags[bin]).max(0.0);
            self.prev_log_mags[bin] = log_mag;

            if bin >= lm_lo && bin <= lm_hi {
                lm_mag_sum += mag;
                mid_flux_sum += diff;
            } else if bin >= mid_lo && bin <= mid_hi {
                mid_mag_sum += mag;
                mid_flux_sum += diff;
            }
            if bin >= hi_lo && bin <= hi_hi {
                hi_mag_sum += mag;
            }
            if bin >= snare_lo && bin <= hi_hi {
                snare_flux_sum += diff;
            }
        }

        let lm_bins = (lm_hi - lm_lo + 1) as f32;
        let mid_bins = (mid_hi - mid_lo + 1) as f32;
        let hi_bins = (hi_hi - hi_lo + 1) as f32;
        let snare_bins = (hi_hi - snare_lo + 1) as f32;
        let mid_flux_bins = (mid_hi - lm_lo + 1) as f32;

        let mid_flux = mid_flux_sum / mid_flux_bins.sqrt();
        let high_flux = snare_flux_sum / snare_bins.sqrt();

        let bass_inst = (low_mag_sum / low_bins * 2.5).clamp(0.0, 1.0);
        let mid_inst = (0.35 * (lm_mag_sum / lm_bins * 3.5)
            + 0.65 * (mid_mag_sum / mid_bins * 5.0))
            .clamp(0.0, 1.0);
        let high_inst = (hi_mag_sum / hi_bins * 9.0).clamp(0.0, 1.0);

        let hop_dur = (LIVE_HOP_SAMPLES as f64) / (self.sample_rate as f64);
        let band_up_alpha = (1.0 - (-hop_dur / 0.010).exp()).clamp(0.0, 1.0) as f32;
        let band_down_alpha = (1.0 - (-hop_dur / 0.045).exp()).clamp(0.0, 1.0) as f32;
        let bass_alpha = if bass_inst > self.bass_energy {
            band_up_alpha
        } else {
            band_down_alpha
        };
        let mid_alpha = if mid_inst > self.mid_energy {
            band_up_alpha
        } else {
            band_down_alpha
        };
        let high_alpha = if high_inst > self.high_energy {
            band_up_alpha
        } else {
            band_down_alpha
        };
        self.bass_energy =
            (self.bass_energy + bass_alpha * (bass_inst - self.bass_energy)).clamp(0.0, 1.0);
        self.mid_energy =
            (self.mid_energy + mid_alpha * (mid_inst - self.mid_energy)).clamp(0.0, 1.0);
        self.high_energy =
            (self.high_energy + high_alpha * (high_inst - self.high_energy)).clamp(0.0, 1.0);

        // 2b. 24-band log-spaced FFT magnitude bars (40 Hz .. 12 kHz) for real-time Spectrum Display
        let f_min = 40.0f32;
        let f_max = 12_000.0f32.min((self.sample_rate as f32) * 0.45);
        let log_ratio = (f_max / f_min).max(2.0).ln();
        for b in 0..SPECTRUM_BANDS {
            let t0 = (b as f32) / (SPECTRUM_BANDS as f32);
            let t1 = ((b + 1) as f32) / (SPECTRUM_BANDS as f32);
            let hz0 = f_min * (t0 * log_ratio).exp();
            let hz1 = f_min * (t1 * log_ratio).exp();
            let (raw_mag, gain_boost) = if hz1 <= 220.0 {
                let lo = ((hz0 / low_hz_per_bin).floor() as usize).clamp(1, FFT_SIZE / 2 - 1);
                let hi = ((hz1 / low_hz_per_bin).ceil() as usize).clamp(lo, FFT_SIZE / 2 - 1);
                let mut sum = 0.0f32;
                for bin in lo..=hi {
                    sum += (low_buf[bin].re * low_buf[bin].re + low_buf[bin].im * low_buf[bin].im)
                        .sqrt()
                        / norm_scale;
                }
                (sum / ((hi - lo + 1) as f32), 2.8)
            } else {
                let lo = ((hz0 / hz_per_bin).floor() as usize).clamp(1, FFT_SIZE / 2 - 1);
                let hi = ((hz1 / hz_per_bin).ceil() as usize).clamp(lo, FFT_SIZE / 2 - 1);
                let mut sum = 0.0f32;
                for bin in lo..=hi {
                    sum +=
                        (buf[bin].re * buf[bin].re + buf[bin].im * buf[bin].im).sqrt() / norm_scale;
                }
                (sum / ((hi - lo + 1) as f32), 3.2 + t0 * 7.5)
            };
            let inst =
                ((1.0 + raw_mag * gain_boost * 6.0).ln() / (1.0f32 + 6.0).ln()).clamp(0.0, 1.0);
            let a = if inst > self.spectrum_bands[b] {
                band_up_alpha
            } else {
                band_down_alpha
            };
            self.spectrum_bands[b] =
                (self.spectrum_bands[b] + a * (inst - self.spectrum_bands[b])).clamp(0.0, 1.0);
        }

        // 3. 1.2s Rolling Median/p90 Self-Normalized Flux Threshold + Decoupled Cooldowns
        let (low_med, low_p90) =
            compute_deque_median_and_p90(&self.low_flux_hist, &mut self.flux_scratch);
        let (mid_med, _) =
            compute_deque_median_and_p90(&self.mid_flux_hist, &mut self.flux_scratch);
        let (high_med, high_p90) =
            compute_deque_median_and_p90(&self.high_flux_hist, &mut self.flux_scratch);
        let low_baseline = 0.65 * low_med + 0.35 * self.low_flux_ema;
        let mid_baseline = 0.65 * mid_med + 0.35 * self.mid_flux_ema;
        let high_baseline = 0.65 * high_med + 0.35 * self.high_flux_ema;

        let flux_ema_alpha = (1.0 - (-hop_dur / 0.22).exp()).clamp(0.0, 1.0) as f32;
        self.low_flux_ema += flux_ema_alpha * (low_flux - self.low_flux_ema);
        self.mid_flux_ema += flux_ema_alpha * (mid_flux - self.mid_flux_ema);
        self.high_flux_ema += flux_ema_alpha * (high_flux - self.high_flux_ema);

        let low_spread = (low_p90 - low_med).max(0.0);
        let high_spread = (high_p90 - high_med).max(0.0);
        // `sensitivity = 0.50` is neutral (1.0x trim); lower raises bar, higher catches softer hits
        let sens_bias = (1.35 - sensitivity.clamp(0.0, 1.0) * 0.70).clamp(0.55, 1.45);
        let low_thresh =
            low_baseline * (1.15 + 0.45 * sens_bias) + (0.42 * low_spread).max(0.025) * sens_bias;
        let high_thresh =
            high_baseline * (1.15 + 0.45 * sens_bias) + (0.40 * high_spread).max(0.018) * sens_bias;

        // Tempo-adaptive physical refractory bounds completely decoupled from visual reaction_speed
        let (kick_cooldown, snare_cooldown) = match self.estimated_bpm {
            Some(bpm) if self.tempo_confidence >= TEMPO_LOCK_CONFIDENCE => {
                let bp = 60.0 / (bpm.clamp(68.0, MAX_DETECT_BPM as f32) as f64);
                (
                    (0.25 * bp).clamp(0.080, 0.15),
                    (0.22 * bp).clamp(0.070, 0.12),
                )
            }
            _ => (0.12, 0.10),
        };

        let kick_hit = low_flux > low_thresh && (hop_t_sec - self.last_kick_sec) >= kick_cooldown;
        let snare_hit =
            high_flux > high_thresh && (hop_t_sec - self.last_snare_sec) >= snare_cooldown;

        let flux_hist_cap = ((1.17 / hop_dur).round() as usize).clamp(FLUX_HISTORY_LEN / 2, 512);
        while self.low_flux_hist.len() >= flux_hist_cap {
            self.low_flux_hist.pop_front();
        }
        self.low_flux_hist.push_back(low_flux);

        while self.mid_flux_hist.len() >= flux_hist_cap {
            self.mid_flux_hist.pop_front();
        }
        self.mid_flux_hist.push_back(mid_flux);

        while self.high_flux_hist.len() >= flux_hist_cap {
            self.high_flux_hist.pop_front();
        }
        self.high_flux_hist.push_back(high_flux);

        if kick_hit {
            self.last_kick_sec = hop_t_sec;
        }
        if snare_hit {
            self.last_snare_sec = hop_t_sec;
        }

        // 4. Multi-Band Onset Envelope + 5.5s Recency-Weighted Tempogram ACF & Comb Phase Tracker
        let low_excess = (low_flux - low_baseline * 1.15).max(0.0);
        let mid_excess = (mid_flux - (mid_baseline * 1.15).max(0.02)).max(0.0);
        let high_excess = (high_flux - high_baseline * 1.15).max(0.0);

        if let Some(bpm) = self.estimated_bpm {
            if self.tempo_confidence >= 0.25 {
                let next_phase = self.beat_phase + (hop_dur as f32) * (bpm / 60.0);
                let crossed_beat = next_phase >= 1.0;
                if crossed_beat {
                    self.internal_beat_count = self.internal_beat_count.saturating_add(1);
                    self.bar_beats_observed = self.bar_beats_observed.saturating_add(1);
                }
                self.beat_phase = next_phase.rem_euclid(1.0);

                // Accumulate 4-beat bar-slot spectral profile around each beat onset
                let onset_slot = if self.beat_phase <= 0.30 {
                    Some((self.internal_beat_count % 4) as usize)
                } else if self.beat_phase >= 0.85 {
                    Some(((self.internal_beat_count + 1) % 4) as usize)
                } else {
                    None
                };
                if let Some(slot) = onset_slot {
                    let alpha = 0.08f32;
                    let kick_sig = (low_excess * 2.0 + bass_inst * 0.5).clamp(0.0, 4.0);
                    let snare_sig = (high_excess * 2.0).clamp(0.0, 4.0);
                    let harm_sig = (mid_excess * 2.2).clamp(0.0, 4.0);
                    let accent_sig = (high_inst * 0.8 + high_excess * 1.2).clamp(0.0, 4.0);
                    self.bar_kick_energy[slot] += alpha * (kick_sig - self.bar_kick_energy[slot]);
                    self.bar_snare_energy[slot] +=
                        alpha * (snare_sig - self.bar_snare_energy[slot]);
                    self.bar_harmonic_flux[slot] +=
                        alpha * (harm_sig - self.bar_harmonic_flux[slot]);
                    self.bar_high_accent[slot] += alpha * (accent_sig - self.bar_high_accent[slot]);
                }

                if crossed_beat && self.bar_beats_observed >= 12 && self.bar_beats_observed % 4 == 0
                {
                    self.evaluate_downbeat_slot();
                }
            }
        }

        let onset_hop = 0.50 * low_excess + 0.25 * mid_excess + 0.25 * high_excess;

        if !self.onset_hop_parity {
            self.onset_accum = onset_hop;
            self.low_onset_accum = low_excess;
            self.onset_hop_parity = true;
        } else {
            let env_sample = self.onset_accum + onset_hop;
            let low_env_sample = self.low_onset_accum + low_excess;
            self.onset_hop_parity = false;
            let env_dt = 2.0 * hop_dur;
            let max_env_len = ((TEMPOGRAM_WINDOW_SEC / env_dt).round() as usize).clamp(64, 1024);
            while self.onset_env.len() >= max_env_len {
                self.onset_env.pop_front();
            }
            self.onset_env.push_back(env_sample);
            while self.low_onset_env.len() >= max_env_len {
                self.low_onset_env.pop_front();
            }
            self.low_onset_env.push_back(low_env_sample);

            if (hop_t_sec - self.last_tempogram_sec) >= TEMPOGRAM_UPDATE_INTERVAL_SEC {
                self.last_tempogram_sec = hop_t_sec;
                self.update_tempogram_bpm_and_phase(env_dt, reaction_speed);
            }
        }

        (kick_hit, snare_hit)
    }

    fn update_tempogram_bpm_and_phase(&mut self, env_dt: f64, reaction_speed: f32) {
        let min_frames = (1.8 / env_dt).round() as usize;
        let n = self.onset_env.len();
        if n < min_frames {
            self.tempo_confidence = 0.0;
            return;
        }

        let slice = self.onset_env.make_contiguous();
        let raw_energy: f64 = slice.iter().map(|&v| (v as f64) * (v as f64)).sum();
        if raw_energy <= 1e-4 {
            self.tempo_confidence = 0.0;
            self.pending_bpm = None;
            self.pending_bpm_hits = 0;
            return;
        }

        // Search slightly past MAX_DETECT_BPM (235 BPM) so 230 BPM retains an interior neighbor
        // for parabolic interpolation instead of clipping on the boundary lag.
        let min_lag = ((60.0 / (MAX_DETECT_BPM + 5.0)) / env_dt).floor().max(1.0) as usize;
        let max_lag = (((60.0 / MIN_DETECT_BPM) / env_dt).ceil() as usize).min(n.saturating_sub(6));
        if max_lag <= min_lag + 2 {
            self.tempo_confidence = 0.0;
            return;
        }

        // 5-tap zero-phase Gaussian smoothing (~23ms FWHM at 48 kHz) tolerates natural +/-15-20ms
        // human/groove micro-timing jitter without smearing 16th notes or shifting beat phase.
        let mut smooth = vec![0.0f64; n];
        for i in 0..n {
            let s_m2 = slice[i.saturating_sub(2)] as f64;
            let s_m1 = slice[i.saturating_sub(1)] as f64;
            let s_0 = slice[i] as f64;
            let s_p1 = slice[(i + 1).min(n - 1)] as f64;
            let s_p2 = slice[(i + 2).min(n - 1)] as f64;
            smooth[i] = 0.10 * s_m2 + 0.20 * s_m1 + 0.40 * s_0 + 0.20 * s_p1 + 0.10 * s_p2;
        }

        // Local moving-average detrending (~0.70s window) removes slow ambient swells and
        // continuous musical beds while preserving rhythmic beat transients (55-230 BPM).
        let half_detrend = ((0.35 / env_dt).round() as usize).clamp(4, n / 4);
        let mut prefix = vec![0.0f64; n + 1];
        for i in 0..n {
            prefix[i + 1] = prefix[i] + smooth[i];
        }

        // Exponential recency weights prioritize the newest 2-3s so track/tempo transitions win
        // quickly without waiting for a full history window to drain.
        let mut weights = vec![0.0f64; n];
        let mut w_sum = 0.0f64;
        let mut centered = vec![0.0f64; n];
        let mut ac_var = 0.0f64;
        for i in 0..n {
            let age_sec = ((n - 1 - i) as f64) * env_dt;
            let w = (-age_sec / TEMPOGRAM_RECENCY_TAU_SEC).exp();
            weights[i] = w;
            w_sum += w;

            let lo = i.saturating_sub(half_detrend);
            let hi = (i + half_detrend + 1).min(n);
            let local_mean = (prefix[hi] - prefix[lo]) / ((hi - lo) as f64);
            let c = smooth[i] - local_mean;
            centered[i] = c;
            ac_var += w * c * c;
        }
        ac_var /= w_sum.max(1e-9);
        if ac_var <= 1.5e-4 {
            self.tempo_confidence = 0.0;
            self.pending_bpm = None;
            self.pending_bpm_hits = 0;
            return;
        }

        // Prepare detrended kick/low-band onset envelope for fast-tempo (184-230 BPM) octave
        // disambiguation so genuine 190-200+ BPM 4-on-the-floor beats separate cleanly from
        // 95-100 BPM tracks with 8th-note hi-hats.
        let low_centered: Option<Vec<f64>> = if self.low_onset_env.len() == n {
            let low_slice = self.low_onset_env.make_contiguous();
            let mut low_smooth = vec![0.0f64; n];
            let mut low_prefix = vec![0.0f64; n + 1];
            for i in 0..n {
                let s_m2 = low_slice[i.saturating_sub(2)] as f64;
                let s_m1 = low_slice[i.saturating_sub(1)] as f64;
                let s_0 = low_slice[i] as f64;
                let s_p1 = low_slice[(i + 1).min(n - 1)] as f64;
                let s_p2 = low_slice[(i + 2).min(n - 1)] as f64;
                let sm = 0.10 * s_m2 + 0.20 * s_m1 + 0.40 * s_0 + 0.20 * s_p1 + 0.10 * s_p2;
                low_smooth[i] = sm;
                low_prefix[i + 1] = low_prefix[i] + sm;
            }
            let mut lc = vec![0.0f64; n];
            let mut low_var = 0.0f64;
            for i in 0..n {
                let lo = i.saturating_sub(half_detrend);
                let hi = (i + half_detrend + 1).min(n);
                let local_mean = (low_prefix[hi] - low_prefix[lo]) / ((hi - lo) as f64);
                let c = low_smooth[i] - local_mean;
                lc[i] = c;
                low_var += weights[i] * c * c;
            }
            if (low_var / w_sum.max(1e-9)) > 1e-4 {
                Some(lc)
            } else {
                None
            }
        } else {
            None
        };
        let eval_low_acf = |lag: usize| -> f64 {
            let Some(ref lc) = low_centered else {
                return 0.0;
            };
            if lag == 0 || lag >= n {
                return 0.0;
            }
            let limit = n - lag;
            let mut dot = 0.0f64;
            let mut ea = 0.0f64;
            let mut eb = 0.0f64;
            for i in 0..limit {
                let wp = weights[i + lag];
                let a = lc[i];
                let b = lc[i + lag];
                dot += wp * a * b;
                ea += wp * a * a;
                eb += wp * b * b;
            }
            let denom = (ea * eb).sqrt();
            if denom > 1e-9 {
                (dot / denom).clamp(0.0, 1.0)
            } else {
                0.0
            }
        };

        // Evaluate unbiased, recency-weighted Pearson correlation across [min_lag..=acf_max_lag]
        // so harmonic comb lookups (2x/3x lag) are balanced across slow and fast tempos alike.
        let acf_max_lag = (max_lag * 2).min(n.saturating_sub(6));
        let mut raw_acf = vec![0.0f64; acf_max_lag + 1];
        let mut weighted_acf = vec![0.0f64; max_lag + 1];
        let mut mean_raw = 0.0f64;
        let mut lag_count = 0usize;

        for lag in min_lag..=acf_max_lag {
            let limit = n - lag;
            let mut dot = 0.0f64;
            let mut ea = 0.0f64;
            let mut eb = 0.0f64;
            for i in 0..limit {
                let wp = weights[i + lag];
                let a = centered[i];
                let b = centered[i + lag];
                dot += wp * a * b;
                ea += wp * a * a;
                eb += wp * b * b;
            }
            let denom = (ea * eb).sqrt();
            let norm_corr = if denom > 1e-9 {
                (dot / denom).clamp(0.0, 1.0)
            } else {
                0.0
            };
            raw_acf[lag] = norm_corr;
            if lag <= max_lag {
                mean_raw += norm_corr;
                lag_count += 1;
            }
        }
        mean_raw /= lag_count.max(1) as f64;

        let mut best_lag = min_lag;
        let mut best_score = f64::NEG_INFINITY;
        for lag in min_lag..=max_lag {
            let mut comb = 0.70 * raw_acf[lag];
            let mut comb_w = 0.70;
            let l2 = lag * 2;
            if l2 <= acf_max_lag {
                comb += 0.20 * raw_acf[l2];
                comb_w += 0.20;
            }
            let l3 = lag * 3;
            if l3 <= acf_max_lag {
                comb += 0.10 * raw_acf[l3];
                comb_w += 0.10;
            }
            comb /= comb_w;

            let cand_bpm = 60.0 / ((lag as f64) * env_dt);
            // Gentle perceptual tempo prior centered around 125 BPM, plus two-band half-time
            // octave disambiguation:
            // - For slow candidates (< 92 BPM): prefer 2x (110-184 BPM) when half_lag has clear support.
            // - For mid-tempo candidates (92-115 BPM, half-time of 184-230 BPM): prefer 2x only when
            //   the kick band itself pulses at 2x (4-on-the-floor hardcore/hardstyle/uptempo) OR the
            //   combined onset envelope shows full beat-strength periodicity at 2x (fast punk/metal/DnB),
            //   preserving genuine 95-105 BPM tracks that merely have 8th-note hi-hats.
            let prior_dist = (cand_bpm - 125.0) / 55.0;
            let mut tempo_prior = 1.0 + 0.14 * (-0.5 * prior_dist * prior_dist).exp();
            if cand_bpm < 92.0 && raw_acf[lag] > 0.12 {
                let half_lag = lag / 2;
                if half_lag >= min_lag && half_lag <= max_lag {
                    let lo_h = half_lag.saturating_sub(1).max(min_lag);
                    let hi_h = (half_lag + 1).min(max_lag);
                    let half_acf = raw_acf[lo_h..=hi_h].iter().copied().fold(0.0f64, f64::max);
                    let double_ratio = half_acf / raw_acf[lag].max(1e-6);
                    let low_lag_acf = eval_low_acf(lag);
                    let low_double_ratio = if low_lag_acf > 0.15 {
                        let low_half_acf = (lo_h..=hi_h).map(&eval_low_acf).fold(0.0f64, f64::max);
                        low_half_acf / low_lag_acf
                    } else {
                        0.0
                    };
                    if low_double_ratio >= 0.55 && double_ratio >= 0.32 {
                        // Kick band itself pulses at 2x (e.g. 170 BPM double-kick / 4-on-the-floor
                        // metal or fast EDM where loud backbeat snares dominate the 85 BPM lag).
                        tempo_prior *= 0.42;
                    } else if double_ratio > 0.35 {
                        let t = ((double_ratio - 0.35) / 0.15).clamp(0.0, 1.0);
                        tempo_prior *= (1.0 - 0.56 * t).max(0.44);
                    }
                }
                // Guard against 1/3 subharmonic aliasing (e.g. 170 BPM -> 56.7 BPM or 200 BPM -> 66.7 BPM)
                let third_lag = lag / 3;
                if third_lag >= min_lag && third_lag <= max_lag {
                    let lo_t = third_lag.saturating_sub(1).max(min_lag);
                    let hi_t = (third_lag + 1).min(max_lag);
                    let third_acf = raw_acf[lo_t..=hi_t].iter().copied().fold(0.0f64, f64::max);
                    let triple_ratio = third_acf / raw_acf[lag].max(1e-6);
                    if triple_ratio >= 0.45 && third_acf >= 0.18 {
                        tempo_prior *= 0.42;
                    }
                }
            } else if cand_bpm < 115.0 && raw_acf[lag] > 0.15 {
                let half_lag = lag / 2;
                if half_lag >= min_lag && half_lag <= max_lag {
                    let lo_h = half_lag.saturating_sub(1).max(min_lag);
                    let hi_h = (half_lag + 1).min(max_lag);
                    let half_acf = raw_acf[lo_h..=hi_h].iter().copied().fold(0.0f64, f64::max);
                    let double_ratio = half_acf / raw_acf[lag].max(1e-6);
                    let low_lag_acf = eval_low_acf(lag);
                    let low_double_ratio = if low_lag_acf > 0.15 {
                        let low_half_acf = (lo_h..=hi_h).map(&eval_low_acf).fold(0.0f64, f64::max);
                        low_half_acf / low_lag_acf
                    } else {
                        0.0
                    };
                    if low_double_ratio >= 0.65 && double_ratio >= 0.50 {
                        tempo_prior *= 0.58;
                    } else if double_ratio > 0.58 {
                        let t = ((double_ratio - 0.58) / 0.12).clamp(0.0, 1.0);
                        tempo_prior *= (1.0 - 0.42 * t).max(0.58);
                    }
                }
            }
            // Gentle continuity prior stabilizes across brief fills while letting genuine track
            // tempo changes win within ~1.5-2s in the recency-weighted window.
            let continuity_prior = match self.estimated_bpm {
                Some(prev) if self.tempo_confidence >= TEMPO_LOCK_CONFIDENCE => {
                    let rel = (cand_bpm - (prev as f64)) / ((prev as f64).max(40.0) * 0.06);
                    1.0 + 0.12 * (-0.5 * rel * rel).exp()
                }
                _ => 1.0,
            };

            let score = comb * tempo_prior * continuity_prior;
            weighted_acf[lag] = score;
            if score > best_score {
                best_score = score;
                best_lag = lag;
            }
        }

        let raw_peak = raw_acf[best_lag];
        if raw_peak <= 1e-6 {
            self.tempo_confidence = 0.0;
            self.pending_bpm = None;
            self.pending_bpm_hits = 0;
            return;
        }
        let prominence = ((raw_peak - mean_raw) / (raw_peak + 1e-6)).clamp(0.0, 1.0);
        let strength = ((raw_peak - 0.12) / 0.45).clamp(0.0, 1.0);
        let confidence = (prominence * strength.sqrt()).clamp(0.0, 1.0) as f32;
        self.tempo_confidence = confidence;

        if confidence < 0.25 {
            self.pending_bpm = None;
            self.pending_bpm_hits = 0;
            return;
        }

        // Parabolic peak interpolation around best_lag
        let refined_lag = if best_lag > min_lag && best_lag < max_lag {
            let y0 = weighted_acf[best_lag - 1];
            let y1 = weighted_acf[best_lag];
            let y2 = weighted_acf[best_lag + 1];
            let denom = y0 - 2.0 * y1 + y2;
            if denom.abs() > 1e-12 {
                let delta = (0.5 * (y0 - y2) / denom).clamp(-0.5, 0.5);
                (best_lag as f64) + delta
            } else {
                best_lag as f64
            }
        } else {
            best_lag as f64
        };

        let had_bpm = self.estimated_bpm.is_some();
        let raw_target_bpm = ((60.0 / (refined_lag * env_dt)) as f32)
            .clamp(MIN_DETECT_BPM as f32, MAX_DETECT_BPM as f32);
        // Octave-lock preservation across quiet breakdowns & percussion fills:
        // - If already locked >= 90 BPM and the candidate drops to ~0.5x (quiet half-time phrasing),
        //   fold it back up to the locked octave and halve the phase lag so the beat grid stays intact.
        // - If already locked >= 115 BPM and the candidate spikes to ~2.0x (fast hi-hat rolls),
        //   fold it back down to the locked octave.
        // - If locked < 115 BPM (e.g. started during a sparse half-time intro at 64-105 BPM) and
        //   the full 2x beat enters (128-210 BPM), allow promoting up to the true full-time tempo.
        let (target_bpm, phase_lag) = match self.estimated_bpm {
            Some(prev) if prev >= 90.0 => {
                let doubled = raw_target_bpm * 2.0;
                let halved = raw_target_bpm * 0.5;
                if doubled <= (MAX_DETECT_BPM as f32 + 5.0)
                    && ((doubled - prev).abs() / prev) <= 0.07
                {
                    (
                        doubled.clamp(MIN_DETECT_BPM as f32, MAX_DETECT_BPM as f32),
                        (refined_lag * 0.5).max(4.0),
                    )
                } else if prev >= 115.0
                    && halved >= MIN_DETECT_BPM as f32
                    && ((halved - prev).abs() / prev) <= 0.07
                {
                    (
                        halved.clamp(MIN_DETECT_BPM as f32, MAX_DETECT_BPM as f32),
                        refined_lag * 2.0,
                    )
                } else {
                    (raw_target_bpm, refined_lag)
                }
            }
            _ => (raw_target_bpm, refined_lag),
        };
        let mut bpm_snapped = false;
        let bpm_jumped = self.prev_locked_bpm.is_some_and(|prev_locked| {
            ((target_bpm - prev_locked).abs() / prev_locked.max(40.0)) > 0.12
        });

        match self.estimated_bpm {
            None => {
                self.estimated_bpm = Some(target_bpm);
                self.pending_bpm = None;
                self.pending_bpm_hits = 0;
            }
            Some(prev) => {
                let rel_diff = (target_bpm - prev).abs() / prev.max(40.0);
                if rel_diff <= 0.06 {
                    self.pending_bpm = None;
                    self.pending_bpm_hits = 0;
                    let bpm_alpha = 0.25 + reaction_speed.clamp(0.05, 1.0) * 0.25;
                    self.estimated_bpm = Some(prev + bpm_alpha * (target_bpm - prev));
                } else {
                    let agrees = self
                        .pending_bpm
                        .is_some_and(|p| ((target_bpm - p).abs() / p.max(40.0)) <= 0.05);
                    if agrees {
                        let avg = 0.5 * (self.pending_bpm.unwrap_or(target_bpm) + target_bpm);
                        self.pending_bpm = Some(avg);
                        self.pending_bpm_hits = self.pending_bpm_hits.saturating_add(1);
                    } else {
                        self.pending_bpm = Some(target_bpm);
                        self.pending_bpm_hits = 1;
                    }
                    // Snap directly once 2 consecutive tempogram ticks (~0.5s) agree on the new tempo
                    // instead of slowly creeping across invalid intermediate BPM values.
                    if self.pending_bpm_hits >= 2 {
                        let confirmed = self.pending_bpm.unwrap_or(target_bpm);
                        self.estimated_bpm = Some(confirmed);
                        self.pending_bpm = None;
                        self.pending_bpm_hits = 0;
                        bpm_snapped = true;
                    }
                }
            }
        }
        if confidence >= TEMPO_LOCK_CONFIDENCE {
            self.prev_locked_bpm = self.estimated_bpm;
        }

        // Comb-filter phase tracker: phi_idx = frames elapsed since the most recent beat
        let period_frames = (phase_lag.round() as usize).max(4);
        let mut best_phi = 0usize;
        let mut best_phi_score = f64::NEG_INFINITY;
        for phi in 0..period_frames {
            let mut score = 0.0f64;
            let mut weight = 1.0f64;
            for k in 0..8usize {
                let offset = phi + ((k as f64) * phase_lag).round() as usize;
                if offset >= n {
                    break;
                }
                score += (slice[n - 1 - offset] as f64) * weight;
                weight *= 0.85;
            }
            if score > best_phi_score {
                best_phi_score = score;
                best_phi = phi;
            }
        }
        if bpm_jumped || bpm_snapped {
            self.reset_downbeat_tracker();
            self.tempo_was_locked = false;
        }
        let target_phase = ((best_phi as f64) / phase_lag).rem_euclid(1.0);
        let cur = self.beat_phase as f64;
        let err = (target_phase - cur + 0.5).rem_euclid(1.0) - 0.5;
        let just_locked = confidence >= TEMPO_LOCK_CONFIDENCE && !self.tempo_was_locked;
        if confidence >= TEMPO_LOCK_CONFIDENCE {
            self.tempo_was_locked = true;
        }
        let phase_alpha = if !had_bpm || just_locked { 1.0 } else { 0.45 };
        let corrected = cur + phase_alpha * err;
        if corrected >= 1.0 {
            self.internal_beat_count = self.internal_beat_count.saturating_add(1);
        } else if corrected < 0.0 {
            self.internal_beat_count = self.internal_beat_count.saturating_sub(1);
        }
        self.beat_phase = corrected.rem_euclid(1.0) as f32;
    }

    /// Evaluates the 4-slot bar profile to estimate Beat 1 (downbeat) using kick/snare
    /// alternation (separating {1,3} from {2,4}) and harmonic/crash accents (favoring Beat 1 over Beat 3).
    fn evaluate_downbeat_slot(&mut self) {
        let mut kick_pair = [0.0f32; 4];
        let mut beat1_accent = [0.0f32; 4];
        for s in 0..4 {
            let s2 = (s + 2) % 4;
            let s1 = (s + 1) % 4;
            let s3 = (s + 3) % 4;
            kick_pair[s] = (self.bar_kick_energy[s] + self.bar_kick_energy[s2])
                + 0.70 * (self.bar_snare_energy[s1] + self.bar_snare_energy[s3])
                - 0.65 * (self.bar_snare_energy[s] + self.bar_snare_energy[s2]);
            beat1_accent[s] = 1.0 * self.bar_kick_energy[s]
                + 1.35 * self.bar_harmonic_flux[s]
                + 0.55 * self.bar_high_accent[s]
                - 0.35 * self.bar_snare_energy[s];
        }

        let norm4 = |vals: [f32; 4]| -> [f32; 4] {
            let min_v = vals.iter().copied().fold(f32::INFINITY, f32::min);
            let max_v = vals.iter().copied().fold(f32::NEG_INFINITY, f32::max);
            let span = max_v - min_v;
            if span <= 1e-4 {
                return [0.0; 4];
            }
            let mut out = [0.0f32; 4];
            for i in 0..4 {
                out[i] = ((vals[i] - min_v) / span).clamp(0.0, 1.0);
            }
            out
        };

        let n_pair = norm4(kick_pair);
        let n_accent = norm4(beat1_accent);
        let mut scores = [0.0f32; 4];
        for s in 0..4 {
            scores[s] = 0.55 * n_pair[s] + 0.45 * n_accent[s];
        }

        let mut best_slot = 0usize;
        let mut best_score = f32::NEG_INFINITY;
        let mut second_score = f32::NEG_INFINITY;
        for (s, &sc) in scores.iter().enumerate() {
            if sc > best_score {
                second_score = best_score;
                best_score = sc;
                best_slot = s;
            } else if sc > second_score {
                second_score = sc;
            }
        }
        let margin = (best_score - second_score).max(0.0);

        if !self.downbeat_locked {
            if margin >= 0.12 {
                self.estimated_downbeat_slot = best_slot;
                self.downbeat_locked = true;
                self.pending_downbeat_slot = None;
                self.pending_downbeat_bars = 0;
            }
        } else if best_slot == self.estimated_downbeat_slot {
            self.pending_downbeat_slot = None;
            self.pending_downbeat_bars = 0;
        } else if margin >= 0.20 {
            if self.pending_downbeat_slot == Some(best_slot) {
                self.pending_downbeat_bars = self.pending_downbeat_bars.saturating_add(1);
                if self.pending_downbeat_bars >= 4 {
                    self.estimated_downbeat_slot = best_slot;
                    self.pending_downbeat_slot = None;
                    self.pending_downbeat_bars = 0;
                }
            } else {
                self.pending_downbeat_slot = Some(best_slot);
                self.pending_downbeat_bars = 1;
            }
        } else {
            self.pending_downbeat_slot = None;
            self.pending_downbeat_bars = 0;
        }

        if self.downbeat_locked {
            let maturity = ((self.bar_beats_observed as f32) / 16.0).clamp(0.5, 1.0);
            if best_slot == self.estimated_downbeat_slot {
                self.downbeat_confidence =
                    ((margin / 0.22).clamp(0.0, 1.0) * maturity).clamp(0.0, 1.0);
            } else {
                self.downbeat_confidence = (self.downbeat_confidence * 0.85).clamp(0.0, 1.0);
            }
        } else {
            self.downbeat_confidence = 0.0;
        }
    }
}

fn compute_deque_median_and_p90(deque: &VecDeque<f32>, scratch: &mut Vec<f32>) -> (f32, f32) {
    if deque.is_empty() {
        return (0.0, 0.0);
    }
    scratch.clear();
    scratch.extend(deque.iter().copied());
    scratch.sort_unstable_by(|a, b| a.total_cmp(b));
    let n = scratch.len();
    let med = scratch[n / 2];
    let p90 = scratch[((n - 1) * 9) / 10];
    (med, p90)
}

/// Returns true when a Linux ALSA/PipeWire/PulseAudio source name represents a
/// system-audio loopback or output monitor source.
pub fn is_linux_monitor_device_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return false;
    }
    lower.ends_with(".monitor")
        || lower.starts_with("monitor of ")
        || lower.contains("monitor of ")
        || lower.contains(".monitor")
        || lower.contains("loopback")
        || lower.contains("snd_aloop")
}

/// Parses `pactl list short sources` output and extracts PipeWire/PulseAudio monitor source names.
pub fn parse_pactl_monitor_sources(output: &str) -> Vec<String> {
    let mut sources = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut cols = trimmed.split_whitespace();
        let _idx = cols.next();
        let Some(source_name) = cols.next() else {
            continue;
        };
        if is_linux_monitor_device_name(source_name)
            && !sources
                .iter()
                .any(|existing: &String| existing == source_name)
        {
            sources.push(source_name.to_string());
        }
    }
    sources
}

/// Orders Linux ALSA/PipeWire/PulseAudio capture device indices for loopback mode:
/// 1. Exact `requested_name` match (if present in ALSA input devices)
/// 2. Explicit monitor/loopback devices (`*.monitor`, `Monitor of ...`, `Loopback`)
/// 3. PipeWire / PulseAudio virtual ALSA capture bridges (`pipewire`, `pulse`)
/// 4. Remaining devices in enumeration order as fallback
pub fn select_linux_loopback_candidate_indices(
    device_names: &[String],
    requested_name: Option<&str>,
) -> Vec<usize> {
    let mut ordered = Vec::with_capacity(device_names.len());
    let mut push_unique = |idx: usize| {
        if !ordered.contains(&idx) {
            ordered.push(idx);
        }
    };

    if let Some(target) = requested_name {
        if let Some(idx) = device_names.iter().position(|name| name == target) {
            push_unique(idx);
        }
    }

    for (idx, name) in device_names.iter().enumerate() {
        if is_linux_monitor_device_name(name) {
            push_unique(idx);
        }
    }

    for (idx, name) in device_names.iter().enumerate() {
        let lower = name.trim().to_ascii_lowercase();
        if lower == "pipewire"
            || lower == "pulse"
            || lower.contains("pipewire")
            || lower.contains("pulse")
        {
            push_unique(idx);
        }
    }

    for idx in 0..device_names.len() {
        push_unique(idx);
    }

    ordered
}

/// Parses a default sink name from `pactl get-default-sink` or `LC_ALL=C pactl info` output.
pub fn parse_pactl_default_sink(output: &str) -> Option<String> {
    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("Default Sink:") {
            let sink = rest.trim();
            if !sink.is_empty() {
                return Some(sink.to_string());
            }
        }
    }
    let single = output.trim();
    if !single.is_empty() && !single.contains('\n') && !single.contains(':') {
        Some(single.to_string())
    } else {
        None
    }
}

/// Resolves which PipeWire/PulseAudio monitor source should be captured via `parec` on Linux.
///
/// Returns `None` if the user explicitly requested a non-monitor ALSA device (e.g. `hw:CARD=Loopback,DEV=0`)
/// or if no monitor source is available, allowing fallback to `cpal`.
pub fn resolve_linux_pulse_monitor_source(
    requested: Option<&str>,
    default_monitor: Option<&str>,
    available_monitors: &[String],
) -> Option<String> {
    if let Some(req) = requested.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(exact) = available_monitors.iter().find(|m| m.as_str() == req) {
            return Some(exact.clone());
        }
        if req.ends_with(".monitor") {
            return Some(req.to_string());
        }
        return None;
    }

    if let Some(def) = default_monitor.map(str::trim).filter(|s| !s.is_empty()) {
        return Some(def.to_string());
    }

    available_monitors.first().cloned()
}

#[cfg(target_os = "linux")]
fn discover_linux_pactl_monitor_sources() -> Vec<String> {
    let Ok(out) = std::process::Command::new("pactl")
        .env("LC_ALL", "C")
        .args(["list", "short", "sources"])
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    parse_pactl_monitor_sources(&stdout)
}

#[cfg(target_os = "linux")]
fn discover_linux_default_monitor_source() -> Option<String> {
    if let Ok(out) = std::process::Command::new("pactl")
        .env("LC_ALL", "C")
        .arg("get-default-sink")
        .output()
    {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            if let Some(sink) = parse_pactl_default_sink(&stdout) {
                return Some(format!("{sink}.monitor"));
            }
        }
    }
    if let Ok(out) = std::process::Command::new("pactl")
        .env("LC_ALL", "C")
        .arg("info")
        .output()
    {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            if let Some(sink) = parse_pactl_default_sink(&stdout) {
                return Some(format!("{sink}.monitor"));
            }
        }
    }
    None
}

/// Enumerates host audio capture devices (plus Windows WASAPI loopback output devices
/// and Linux PipeWire/PulseAudio monitor sources).
pub fn list_audio_input_devices() -> Vec<AudioInputDeviceInfo> {
    let host = cpal::default_host();
    let default_in_name = host.default_input_device().and_then(|d| d.name().ok());
    let mut devices = Vec::new();

    if let Ok(inputs) = host.input_devices() {
        for dev in inputs {
            if let Ok(name) = dev.name() {
                let is_default = default_in_name.as_deref() == Some(name.as_str());
                #[cfg(target_os = "linux")]
                let is_loopback = is_linux_monitor_device_name(&name);
                #[cfg(not(target_os = "linux"))]
                let is_loopback = false;
                devices.push(AudioInputDeviceInfo {
                    name,
                    is_loopback,
                    is_default,
                });
            }
        }
    }

    // On Windows (WASAPI), output devices can be opened as loopback input streams via cpal.
    #[cfg(target_os = "windows")]
    {
        let default_out_name = host.default_output_device().and_then(|d| d.name().ok());
        if let Ok(outputs) = host.output_devices() {
            for dev in outputs {
                if let Ok(name) = dev.name() {
                    let is_default = default_out_name.as_deref() == Some(name.as_str());
                    devices.push(AudioInputDeviceInfo {
                        name,
                        is_loopback: true,
                        is_default,
                    });
                }
            }
        }
    }

    // On Linux (PipeWire/PulseAudio), surface monitor sources discovered via `pactl`
    // when ALSA enumeration does not list them individually.
    #[cfg(target_os = "linux")]
    {
        let default_monitor = discover_linux_default_monitor_source();
        for source_name in discover_linux_pactl_monitor_sources() {
            if !devices.iter().any(|d| d.name == source_name) {
                let is_default = default_monitor.as_deref() == Some(source_name.as_str());
                devices.push(AudioInputDeviceInfo {
                    name: source_name,
                    is_loopback: true,
                    is_default,
                });
            }
        }
    }

    devices
}

pub type LiveAudioMetricsCallback = Arc<dyn Fn(LiveAudioMetrics) + Send + Sync>;

pub struct LiveAudioCapture {
    stop_flag: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
    config: Arc<ArcSwap<LiveAudioConfig>>,
    metrics: Arc<ArcSwap<LiveAudioMetrics>>,
    active_device: Arc<ArcSwap<Option<String>>>,
    last_error: Arc<ArcSwap<Option<String>>>,
}

impl Default for LiveAudioCapture {
    fn default() -> Self {
        Self::new()
    }
}

impl LiveAudioCapture {
    pub fn new() -> Self {
        Self {
            stop_flag: Arc::new(AtomicBool::new(false)),
            worker: None,
            config: Arc::new(ArcSwap::from_pointee(LiveAudioConfig::default())),
            metrics: Arc::new(ArcSwap::from_pointee(LiveAudioMetrics::default())),
            active_device: Arc::new(ArcSwap::from_pointee(None)),
            last_error: Arc::new(ArcSwap::from_pointee(None)),
        }
    }

    pub fn config(&self) -> LiveAudioConfig {
        (**self.config.load()).clone()
    }

    pub fn shared_config(&self) -> Arc<ArcSwap<LiveAudioConfig>> {
        Arc::clone(&self.config)
    }

    pub fn shared_metrics(&self) -> Arc<ArcSwap<LiveAudioMetrics>> {
        Arc::clone(&self.metrics)
    }

    pub fn metrics(&self) -> LiveAudioMetrics {
        **self.metrics.load()
    }

    pub fn active_device(&self) -> Option<String> {
        (**self.active_device.load()).clone()
    }

    pub fn last_error(&self) -> Option<String> {
        (**self.last_error.load()).clone()
    }

    pub fn update_config_only(&self, cfg: LiveAudioConfig) {
        self.config.store(Arc::new(cfg));
    }

    pub fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
        self.active_device.store(Arc::new(None));
        self.metrics.store(Arc::new(LiveAudioMetrics::default()));
    }

    pub fn start(
        &mut self,
        cfg: LiveAudioConfig,
        on_metrics: LiveAudioMetricsCallback,
    ) -> Result<String, String> {
        self.stop();
        self.config.store(Arc::new(cfg));

        let stop_flag = Arc::new(AtomicBool::new(false));
        self.stop_flag = Arc::clone(&stop_flag);
        let shared_cfg = Arc::clone(&self.config);
        let shared_metrics = Arc::clone(&self.metrics);
        let shared_device = Arc::clone(&self.active_device);
        let shared_error = Arc::clone(&self.last_error);

        let (tx, rx) = std::sync::mpsc::channel::<Result<String, String>>();

        let handle = std::thread::Builder::new()
            .name("taktlight-live-audio".into())
            .spawn(move || {
                let analyzer = Arc::new(parking_lot::Mutex::new(LiveAudioAnalyzer::new(48_000)));
                let epoch = Instant::now();
                let last_callback_ns = Arc::new(AtomicU64::new(0));
                let stream_error_flag = Arc::new(AtomicBool::new(false));

                let initial_cfg = shared_cfg.load();
                let (stream, resolved_name, sample_rate) = match open_capture_stream(
                    &initial_cfg,
                    &analyzer,
                    &shared_cfg,
                    &shared_metrics,
                    &on_metrics,
                    &epoch,
                    &last_callback_ns,
                    &stream_error_flag,
                    &shared_error,
                ) {
                    Ok(opened) => opened,
                    Err(e) => {
                        shared_error.store(Arc::new(Some(e.clone())));
                        let _ = tx.send(Err(e));
                        return;
                    }
                };
                analyzer.lock().set_sample_rate(sample_rate);
                shared_device.store(Arc::new(Some(resolved_name.clone())));
                shared_error.store(Arc::new(None));

                if let Err(e) = stream.play() {
                    let msg =
                        format!("Failed to start audio capture stream on '{resolved_name}': {e}");
                    shared_error.store(Arc::new(Some(msg.clone())));
                    let _ = tx.send(Err(msg));
                    return;
                }

                let mut active_stream = Some(stream);
                let mut last_reconnect_attempt = Instant::now();
                let _ = tx.send(Ok(resolved_name));

                while !stop_flag.load(Ordering::Relaxed) {
                    std::thread::sleep(Duration::from_millis(25));
                    if stop_flag.load(Ordering::Relaxed) {
                        break;
                    }

                    // Automatic endpoint failover & format-change recovery
                    if stream_error_flag.swap(false, Ordering::AcqRel) || active_stream.is_none() {
                        let min_wait = if active_stream.is_some() {
                            Duration::from_millis(150)
                        } else {
                            Duration::from_millis(1000)
                        };
                        drop(active_stream.take());
                        if last_reconnect_attempt.elapsed() >= min_wait {
                            last_reconnect_attempt = Instant::now();
                            let cur_cfg = shared_cfg.load();
                            match open_capture_stream(
                                &cur_cfg,
                                &analyzer,
                                &shared_cfg,
                                &shared_metrics,
                                &on_metrics,
                                &epoch,
                                &last_callback_ns,
                                &stream_error_flag,
                                &shared_error,
                            ) {
                                Ok((new_stream, new_name, new_sr)) => {
                                    if new_stream.play().is_ok() {
                                        analyzer.lock().set_sample_rate(new_sr);
                                        shared_device.store(Arc::new(Some(new_name)));
                                        shared_error.store(Arc::new(None));
                                        last_callback_ns.store(
                                            epoch.elapsed().as_nanos() as u64,
                                            Ordering::Release,
                                        );
                                        active_stream = Some(new_stream);
                                    }
                                }
                                Err(e) => {
                                    shared_device.store(Arc::new(None));
                                    shared_error.store(Arc::new(Some(e)));
                                }
                            }
                        }
                    }

                    // WASAPI loopback silence watchdog: synthesize silent frames if > 80 ms elapsed
                    let now_ns = epoch.elapsed().as_nanos() as u64;
                    let prev_ns = last_callback_ns.load(Ordering::Acquire);
                    if now_ns.saturating_sub(prev_ns) > 80_000_000 {
                        let cur_cfg = shared_cfg.load();
                        let now_sec = epoch.elapsed().as_secs_f64();
                        let maybe_m = {
                            let mut guard = analyzer.lock();
                            if last_callback_ns.load(Ordering::Acquire) == prev_ns {
                                Some(guard.process_silence_tick(0.025, &cur_cfg, now_sec))
                            } else {
                                None
                            }
                        };
                        if let Some(m) = maybe_m {
                            if last_callback_ns.load(Ordering::Acquire) == prev_ns {
                                shared_metrics.store(Arc::new(m));
                                on_metrics(m);
                            }
                        }
                    }
                }
                drop(active_stream);
            })
            .map_err(|e| format!("Failed to spawn live audio thread: {e}"))?;

        match rx.recv_timeout(Duration::from_secs(3)) {
            Ok(Ok(name)) => {
                self.worker = Some(handle);
                Ok(name)
            }
            Ok(Err(err)) => {
                let _ = handle.join();
                let mut disabled = (**self.config.load()).clone();
                disabled.enabled = false;
                self.config.store(Arc::new(disabled));
                self.active_device.store(Arc::new(None));
                self.last_error.store(Arc::new(Some(err.clone())));
                Err(err)
            }
            Err(_) => {
                self.stop_flag.store(true, Ordering::SeqCst);
                let _ = handle.join();
                let mut disabled = (**self.config.load()).clone();
                disabled.enabled = false;
                self.config.store(Arc::new(disabled));
                self.active_device.store(Arc::new(None));
                let err = "Timed out initializing live audio capture".to_string();
                self.last_error.store(Arc::new(Some(err.clone())));
                Err(err)
            }
        }
    }
}

impl Drop for LiveAudioCapture {
    fn drop(&mut self) {
        self.stop();
    }
}

enum CaptureStream {
    Cpal(cpal::Stream),
    #[cfg(target_os = "linux")]
    #[allow(dead_code)]
    PulseMonitor(PulseMonitorStream),
}

impl CaptureStream {
    fn play(&self) -> Result<(), String> {
        match self {
            CaptureStream::Cpal(s) => s.play().map_err(|e| e.to_string()),
            #[cfg(target_os = "linux")]
            CaptureStream::PulseMonitor(_) => Ok(()),
        }
    }
}

#[cfg(target_os = "linux")]
struct PulseMonitorStream {
    stop_flag: Arc<AtomicBool>,
    child: Arc<parking_lot::Mutex<Option<std::process::Child>>>,
    reader: Option<JoinHandle<()>>,
}

#[cfg(target_os = "linux")]
impl Drop for PulseMonitorStream {
    fn drop(&mut self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        if let Some(mut child) = self.child.lock().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(handle) = self.reader.take() {
            let _ = handle.join();
        }
    }
}

#[cfg(target_os = "linux")]
#[allow(clippy::too_many_arguments)]
fn open_linux_pulse_monitor_stream(
    source_name: &str,
    analyzer: &Arc<parking_lot::Mutex<LiveAudioAnalyzer>>,
    shared_cfg: &Arc<ArcSwap<LiveAudioConfig>>,
    shared_metrics: &Arc<ArcSwap<LiveAudioMetrics>>,
    on_metrics: &LiveAudioMetricsCallback,
    epoch: &Instant,
    last_callback_ns: &Arc<AtomicU64>,
    stream_error_flag: &Arc<AtomicBool>,
    shared_error: &Arc<ArcSwap<Option<String>>>,
) -> Result<(CaptureStream, String, u32), String> {
    use std::io::Read;
    use std::process::{Command, Stdio};

    const SAMPLE_RATE: u32 = 48_000;
    const CHANNELS: usize = 2;

    let mut child = Command::new("parec")
        .arg(format!("--device={source_name}"))
        .arg("--format=float32le")
        .arg(format!("--rate={SAMPLE_RATE}"))
        .arg(format!("--channels={CHANNELS}"))
        .arg("--raw")
        .arg("--latency-msec=20")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to launch parec for '{source_name}': {e}"))?;

    // Briefly probe whether parec exited immediately (e.g. invalid source or missing PulseAudio/PipeWire daemon)
    // so open_capture_stream can fall back to cpal instead of infinitely respawning parec every 1s.
    std::thread::sleep(Duration::from_millis(60));
    if let Ok(Some(status)) = child.try_wait() {
        let mut stderr_buf = String::new();
        if let Some(mut err_pipe) = child.stderr.take() {
            let _ = err_pipe.read_to_string(&mut stderr_buf);
        }
        let detail = stderr_buf.trim();
        let msg = if detail.is_empty() {
            format!("parec exited immediately ({status}) for source '{source_name}'")
        } else {
            format!("parec failed for source '{source_name}': {detail}")
        };
        return Err(msg);
    }

    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| format!("Failed to capture parec stdout for '{source_name}'"))?;

    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_cb = Arc::clone(&stop_flag);
    let child_slot = Arc::new(parking_lot::Mutex::new(Some(child)));
    let analyzer_cb = Arc::clone(analyzer);
    let shared_cfg_cb = Arc::clone(shared_cfg);
    let shared_metrics_cb = Arc::clone(shared_metrics);
    let on_metrics_cb = Arc::clone(on_metrics);
    let epoch_cb = *epoch;
    let last_cb_ns = Arc::clone(last_callback_ns);
    let err_flag_cb = Arc::clone(stream_error_flag);
    let err_store_cb = Arc::clone(shared_error);
    let source_owned = source_name.to_string();

    let reader = std::thread::Builder::new()
        .name("taktlight-pulse-monitor".into())
        .spawn(move || {
            let mut raw = vec![0u8; LIVE_HOP_SAMPLES * CHANNELS * 4];
            let mut mono = Vec::with_capacity(LIVE_HOP_SAMPLES);
            while !stop_cb.load(Ordering::Relaxed) {
                match stdout.read_exact(&mut raw) {
                    Ok(()) => {
                        mono.clear();
                        for frame in raw.chunks_exact(CHANNELS * 4) {
                            let l = f32::from_le_bytes([frame[0], frame[1], frame[2], frame[3]]);
                            let r = f32::from_le_bytes([frame[4], frame[5], frame[6], frame[7]]);
                            let l = if l.is_finite() { l } else { 0.0 };
                            let r = if r.is_finite() { r } else { 0.0 };
                            mono.push(0.5 * (l + r));
                        }
                        dispatch_mono_samples(
                            &mono,
                            &analyzer_cb,
                            &shared_cfg_cb,
                            &shared_metrics_cb,
                            &on_metrics_cb,
                            &epoch_cb,
                            &last_cb_ns,
                        );
                    }
                    Err(e) => {
                        if !stop_cb.load(Ordering::Relaxed) {
                            err_store_cb.store(Arc::new(Some(format!(
                                "PulseAudio/PipeWire monitor stream ended on '{source_owned}': {e}"
                            ))));
                            err_flag_cb.store(true, Ordering::Release);
                        }
                        break;
                    }
                }
            }
        })
        .map_err(|e| format!("Failed to spawn parec reader thread: {e}"))?;

    Ok((
        CaptureStream::PulseMonitor(PulseMonitorStream {
            stop_flag,
            child: child_slot,
            reader: Some(reader),
        }),
        source_name.to_string(),
        SAMPLE_RATE,
    ))
}

#[allow(clippy::too_many_arguments)]
fn open_capture_stream(
    cfg: &LiveAudioConfig,
    analyzer: &Arc<parking_lot::Mutex<LiveAudioAnalyzer>>,
    shared_cfg: &Arc<ArcSwap<LiveAudioConfig>>,
    shared_metrics: &Arc<ArcSwap<LiveAudioMetrics>>,
    on_metrics: &LiveAudioMetricsCallback,
    epoch: &Instant,
    last_callback_ns: &Arc<AtomicU64>,
    stream_error_flag: &Arc<AtomicBool>,
    shared_error: &Arc<ArcSwap<Option<String>>>,
) -> Result<(CaptureStream, String, u32), String> {
    // On Linux (PipeWire/PulseAudio), cpal's ALSA backend cannot open `.monitor` sources
    // directly and falls back to the default microphone. Capture the monitor source via `parec`.
    #[cfg(target_os = "linux")]
    if cfg.loopback {
        let monitors = discover_linux_pactl_monitor_sources();
        let default_mon = discover_linux_default_monitor_source();
        if let Some(source_name) = resolve_linux_pulse_monitor_source(
            cfg.device_name.as_deref(),
            default_mon.as_deref(),
            &monitors,
        ) {
            if let Ok(opened) = open_linux_pulse_monitor_stream(
                &source_name,
                analyzer,
                shared_cfg,
                shared_metrics,
                on_metrics,
                epoch,
                last_callback_ns,
                stream_error_flag,
                shared_error,
            ) {
                return Ok(opened);
            }
        }
    }

    let host = cpal::default_host();

    let mut candidates: Vec<(cpal::Device, bool)> = Vec::new();
    if cfg.loopback {
        #[cfg(target_os = "windows")]
        {
            if let Some(ref target) = cfg.device_name {
                if let Some(d) = host.output_devices().ok().and_then(|mut it| {
                    it.find(|d| d.name().ok().as_deref() == Some(target.as_str()))
                }) {
                    candidates.push((d, true));
                }
            }
            if let Some(d) = host.default_output_device() {
                candidates.push((d, true));
            }
        }
        #[cfg(target_os = "linux")]
        {
            if let Ok(inputs) = host.input_devices() {
                let mut input_devs: Vec<(String, cpal::Device)> = Vec::new();
                for dev in inputs {
                    if let Ok(name) = dev.name() {
                        input_devs.push((name, dev));
                    }
                }
                let names: Vec<String> = input_devs.iter().map(|(n, _)| n.clone()).collect();
                let order =
                    select_linux_loopback_candidate_indices(&names, cfg.device_name.as_deref());
                let mut slots: Vec<Option<cpal::Device>> =
                    input_devs.into_iter().map(|(_, d)| Some(d)).collect();
                for idx in order {
                    if let Some(dev) = slots.get_mut(idx).and_then(Option::take) {
                        // Linux ALSA/PipeWire/PulseAudio monitor sources are opened as standard input streams.
                        candidates.push((dev, false));
                    }
                }
            }
        }
        if let Some(d) = host.default_input_device() {
            candidates.push((d, false));
        }
    } else {
        if let Some(ref target) = cfg.device_name {
            if let Some(d) = host
                .input_devices()
                .ok()
                .and_then(|mut it| it.find(|d| d.name().ok().as_deref() == Some(target.as_str())))
            {
                candidates.push((d, false));
            }
        }
        if let Some(d) = host.default_input_device() {
            candidates.push((d, false));
        }
        #[cfg(target_os = "windows")]
        {
            if let Some(d) = host.default_output_device() {
                candidates.push((d, true));
            }
        }
    }

    if candidates.is_empty() {
        return Err("No audio input device available".to_string());
    }

    let mut last_err = String::from("No compatible audio stream found");
    for (device, is_loopback) in candidates {
        let resolved_name = device
            .name()
            .unwrap_or_else(|_| "Default Audio Input".into());
        let supported = if is_loopback {
            device
                .default_output_config()
                .or_else(|_| device.default_input_config())
        } else {
            device.default_input_config()
        };
        let supported_cfg = match supported {
            Ok(c) => c,
            Err(e) => {
                last_err = format!("Failed to query audio config for '{resolved_name}': {e}");
                continue;
            }
        };

        let sample_rate = supported_cfg.sample_rate().0;
        let channels = supported_cfg.channels() as usize;
        let sample_format = supported_cfg.sample_format();
        let stream_cfg: cpal::StreamConfig = supported_cfg.into();

        let err_flag_cb = Arc::clone(stream_error_flag);
        let err_store_cb = Arc::clone(shared_error);
        let err_fn = move |err: cpal::StreamError| {
            err_store_cb.store(Arc::new(Some(err.to_string())));
            err_flag_cb.store(true, Ordering::Release);
        };

        let analyzer_cb = Arc::clone(analyzer);
        let shared_cfg_cb = Arc::clone(shared_cfg);
        let shared_metrics_cb = Arc::clone(shared_metrics);
        let on_metrics_cb = Arc::clone(on_metrics);
        let epoch_cb = *epoch;
        let last_cb_ns = Arc::clone(last_callback_ns);

        let stream_res = match sample_format {
            cpal::SampleFormat::F32 => device
                .build_input_stream(
                    &stream_cfg,
                    move |data: &[f32], _| {
                        let ch = channels.max(1);
                        let mut mono = Vec::with_capacity(data.len() / ch);
                        for frame in data.chunks(ch) {
                            let sum: f32 = frame
                                .iter()
                                .copied()
                                .map(|s| if s.is_finite() { s } else { 0.0 })
                                .sum();
                            let avg = sum / (frame.len() as f32);
                            mono.push(if avg.is_finite() { avg } else { 0.0 });
                        }
                        dispatch_mono_samples(
                            &mono,
                            &analyzer_cb,
                            &shared_cfg_cb,
                            &shared_metrics_cb,
                            &on_metrics_cb,
                            &epoch_cb,
                            &last_cb_ns,
                        );
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| e.to_string()),
            cpal::SampleFormat::I16 => device
                .build_input_stream(
                    &stream_cfg,
                    move |data: &[i16], _| {
                        let ch = channels.max(1);
                        let mut mono = Vec::with_capacity(data.len() / ch);
                        for frame in data.chunks(ch) {
                            let sum: f32 = frame.iter().map(|&s| (s as f32) / 32768.0).sum();
                            mono.push(sum / (frame.len() as f32));
                        }
                        dispatch_mono_samples(
                            &mono,
                            &analyzer_cb,
                            &shared_cfg_cb,
                            &shared_metrics_cb,
                            &on_metrics_cb,
                            &epoch_cb,
                            &last_cb_ns,
                        );
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| e.to_string()),
            cpal::SampleFormat::U16 => device
                .build_input_stream(
                    &stream_cfg,
                    move |data: &[u16], _| {
                        let ch = channels.max(1);
                        let mut mono = Vec::with_capacity(data.len() / ch);
                        for frame in data.chunks(ch) {
                            let sum: f32 = frame
                                .iter()
                                .map(|&s| ((s as f32) - 32768.0) / 32768.0)
                                .sum();
                            mono.push(sum / (frame.len() as f32));
                        }
                        dispatch_mono_samples(
                            &mono,
                            &analyzer_cb,
                            &shared_cfg_cb,
                            &shared_metrics_cb,
                            &on_metrics_cb,
                            &epoch_cb,
                            &last_cb_ns,
                        );
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| e.to_string()),
            other => Err(format!("Unsupported sample format: {other:?}")),
        };

        match stream_res {
            Ok(stream) => return Ok((CaptureStream::Cpal(stream), resolved_name, sample_rate)),
            Err(e) => {
                last_err =
                    format!("Failed to build audio capture stream on '{resolved_name}': {e}");
            }
        }
    }

    Err(last_err)
}

fn dispatch_mono_samples(
    mono: &[f32],
    analyzer: &parking_lot::Mutex<LiveAudioAnalyzer>,
    shared_cfg: &ArcSwap<LiveAudioConfig>,
    shared_metrics: &ArcSwap<LiveAudioMetrics>,
    on_metrics: &LiveAudioMetricsCallback,
    epoch: &Instant,
    last_callback_ns: &AtomicU64,
) {
    last_callback_ns.store(epoch.elapsed().as_nanos() as u64, Ordering::Release);
    let cfg = shared_cfg.load();
    let now_sec = epoch.elapsed().as_secs_f64();
    let metrics = {
        let mut guard = analyzer.lock();
        guard.set_phase_offset_ms(cfg.phase_offset_ms);
        guard.process_samples_ex(
            mono,
            cfg.gain,
            cfg.auto_gain,
            cfg.sensitivity,
            cfg.reaction_speed,
            now_sec,
        )
    };
    shared_metrics.store(Arc::new(metrics));
    on_metrics(metrics);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::PI;

    #[test]
    fn live_analyzer_detects_kick_transients_and_estimates_bpm() {
        let sr = 44_100u32;
        let mut analyzer = LiveAudioAnalyzer::new(sr);
        let hop = 512usize;
        let total_sec = 4.0f64;
        let total_samples = (total_sec * sr as f64) as usize;
        let beat_interval = 0.5f64; // 120 BPM

        let mut pcm = vec![0.0f32; total_samples];
        for beat in 0..8 {
            let start = (beat as f64 * beat_interval * sr as f64) as usize;
            let len = (0.08 * sr as f64) as usize;
            for i in 0..len {
                if start + i < total_samples {
                    let t = i as f32 / sr as f32;
                    let env = (-t * 28.0).exp();
                    pcm[start + i] += (2.0 * PI * 75.0 * t).sin() * env * 0.95;
                }
            }
        }

        let mut kicks = 0usize;
        let mut last_metrics = LiveAudioMetrics::default();
        for (chunk_idx, chunk) in pcm.chunks(hop).enumerate() {
            let now_sec = ((chunk_idx + 1) * hop) as f64 / sr as f64;
            last_metrics = analyzer.process_samples(chunk, 1.0, 0.65, now_sec);
            if last_metrics.kick_triggered {
                kicks += 1;
            }
        }

        assert!(kicks >= 4, "expected >= 4 kick detections, got {kicks}");
        let est = last_metrics.estimated_bpm.expect("expected estimated BPM");
        assert!((est - 120.0).abs() < 8.0, "expected ~120 BPM, got {est}");
    }

    #[test]
    fn live_analyzer_detects_high_band_snare_burst() {
        let sr = 44_100u32;
        let mut analyzer = LiveAudioAnalyzer::new(sr);
        let hop = 512usize;
        let mut pcm = vec![0.0f32; sr as usize * 2];

        // Inject a 3.5 kHz burst at t = 0.5s
        let start = (0.5 * sr as f64) as usize;
        for i in 0..2048 {
            let t = i as f32 / sr as f32;
            pcm[start + i] = (2.0 * PI * 3500.0 * t).sin() * (-t * 18.0).exp() * 0.9;
        }

        let mut snare_hits = 0usize;
        for (chunk_idx, chunk) in pcm.chunks(hop).enumerate() {
            let now_sec = ((chunk_idx + 1) * hop) as f64 / sr as f64;
            let m = analyzer.process_samples(chunk, 1.0, 0.7, now_sec);
            if m.snare_triggered {
                snare_hits += 1;
            }
        }
        assert!(snare_hits >= 1, "expected at least 1 snare transient");
    }

    #[test]
    fn reaction_speed_controls_rms_smoothing_and_transient_cooldown() {
        let sr = 44_100u32;
        let mut slow = LiveAudioAnalyzer::new(sr);
        let mut fast = LiveAudioAnalyzer::new(sr);

        // Single loud burst chunk -> fast reaction speed rises higher immediately than slow
        let burst = vec![0.8f32; 512];
        let m_slow = slow.process_samples_with_speed(&burst, 1.0, 0.55, 0.1, 0.05);
        let m_fast = fast.process_samples_with_speed(&burst, 1.0, 0.55, 1.0, 0.05);
        assert!(
            m_fast.rms_level > m_slow.rms_level + 0.15,
            "fast RMS ({}) should react faster than slow RMS ({})",
            m_fast.rms_level,
            m_slow.rms_level
        );

        // Double-kick separated by 0.20s: because cooldowns are decoupled from reaction_speed,
        // both slow and fast reaction settings retain full onset resolution on fast beats.
        let mut slow_k = LiveAudioAnalyzer::new(sr);
        let mut fast_k = LiveAudioAnalyzer::new(sr);
        let mut pcm = vec![0.0f32; sr as usize];
        for &onset_sec in &[0.20f64, 0.40f64] {
            let start = (onset_sec * sr as f64) as usize;
            let len = (0.06 * sr as f64) as usize;
            for i in 0..len {
                let t = i as f32 / sr as f32;
                pcm[start + i] += (2.0 * PI * 75.0 * t).sin() * (-t * 32.0).exp() * 0.95;
            }
        }
        let mut slow_hits = 0usize;
        let mut fast_hits = 0usize;
        for (idx, chunk) in pcm.chunks(512).enumerate() {
            let now_sec = ((idx + 1) * 512) as f64 / sr as f64;
            if slow_k
                .process_samples_with_speed(chunk, 1.0, 0.75, 0.1, now_sec)
                .kick_triggered
            {
                slow_hits += 1;
            }
            if fast_k
                .process_samples_with_speed(chunk, 1.0, 0.75, 1.0, now_sec)
                .kick_triggered
            {
                fast_hits += 1;
            }
        }
        assert!(
            slow_hits >= 2,
            "low reaction speed must not drop rapid 0.20s double-kick, got {slow_hits}"
        );
        assert!(
            fast_hits >= 2,
            "fast reaction should catch both hits, got {fast_hits}"
        );
    }

    #[test]
    fn auto_gain_normalizes_quiet_and_hot_signals_without_boosting_silence() {
        let sr = 48_000u32;
        let mut quiet = LiveAudioAnalyzer::new(sr);
        let mut hot = LiveAudioAnalyzer::new(sr);
        let mut silent = LiveAudioAnalyzer::new(sr);

        // 4 seconds of -30 dBFS (peak ~0.032) vs 0 dBFS (peak 1.0) vs digital silence (<1e-4)
        let mut q_metrics = LiveAudioMetrics::default();
        let mut h_metrics = LiveAudioMetrics::default();
        let mut s_metrics = LiveAudioMetrics::default();
        let mut q_buf = [0.0f32; 512];
        let mut h_buf = [0.0f32; 512];
        let mut s_buf = [0.0f32; 512];
        let steps = (4.0 * sr as f64 / 512.0) as usize;
        for step in 0..steps {
            for i in 0..512 {
                let n = (step * 512 + i) as f32 / sr as f32;
                let phase = (2.0 * PI * 110.0 * n).sin();
                q_buf[i] = phase * 0.032;
                h_buf[i] = phase * 1.0;
                s_buf[i] = 1e-6;
            }
            let now = ((step + 1) * 512) as f64 / sr as f64;
            q_metrics = quiet.process_samples_ex(&q_buf, 1.0, true, 0.55, 0.45, now);
            h_metrics = hot.process_samples_ex(&h_buf, 1.0, true, 0.55, 0.45, now);
            s_metrics = silent.process_samples_ex(&s_buf, 1.0, true, 0.55, 0.45, now);
        }

        assert!(
            q_metrics.rms_level > 0.14 && h_metrics.rms_level < 0.85,
            "auto_gain should boost -30 dBFS ({}) and tame hot 0 dBFS ({})",
            q_metrics.rms_level,
            h_metrics.rms_level
        );
        assert!(
            (q_metrics.rms_level - h_metrics.rms_level).abs() < 0.25,
            "quiet ({}) and hot ({}) should converge near similar working RMS range",
            q_metrics.rms_level,
            h_metrics.rms_level
        );
        assert!(
            s_metrics.rms_level < 0.005,
            "auto_gain must not amplify digital silence floor, got {}",
            s_metrics.rms_level
        );
    }

    #[test]
    fn silence_tick_decays_metrics_after_wasapi_loopback_stall() {
        let sr = 48_000u32;
        let mut analyzer = LiveAudioAnalyzer::new(sr);
        let cfg = LiveAudioConfig::default();

        // Feed a strong 70 Hz kick burst
        let mut pcm = [0.0f32; 2048];
        for (i, sample) in pcm.iter_mut().enumerate() {
            let t = i as f32 / sr as f32;
            *sample = (2.0 * PI * 70.0 * t).sin() * 0.9;
        }
        let active = analyzer.process_samples_ex(&pcm, 1.0, false, 0.75, 0.65, 0.1);
        assert!(active.rms_level > 0.2);

        // Simulate WASAPI callback stall: synthesize 2.5s of watchdog silent ticks at 25ms steps
        let mut decayed = active;
        for step in 1..=100 {
            let now = 0.1 + (step as f64) * 0.025;
            decayed = analyzer.process_silence_tick(0.025, &cfg, now);
        }
        assert!(
            decayed.rms_level < 0.01 && decayed.kick_pulse < 0.01,
            "silence watchdog ticks must decay metrics toward zero (rms={}, pulse={})",
            decayed.rms_level,
            decayed.kick_pulse
        );
    }

    fn synth_beat_stream(
        sr: u32,
        duration_sec: f64,
        bpm: f32,
        syncopated_hiphop: bool,
        with_snare: bool,
    ) -> LiveAudioMetrics {
        let mut analyzer = LiveAudioAnalyzer::new(sr);
        let beat_sec = 60.0 / bpm as f64;
        let total = (duration_sec * sr as f64) as usize;
        let mut pcm = vec![0.0f32; total];
        let mut beat = 0usize;
        loop {
            let bt = (beat as f64) * beat_sec;
            if bt >= duration_sec - 0.1 {
                break;
            }
            // Kick on every beat (plus syncopated 3/4-beat kick in hip-hop)
            let kick_offsets = if syncopated_hiphop && beat % 2 == 0 {
                vec![0.0, 0.75 * beat_sec]
            } else {
                vec![0.0]
            };
            for off in kick_offsets {
                let start = ((bt + off) * sr as f64) as usize;
                let len = (0.07 * sr as f64) as usize;
                for i in 0..len {
                    if start + i < total {
                        let t = i as f32 / sr as f32;
                        pcm[start + i] += (2.0 * PI * 68.0 * t).sin() * (-t * 36.0).exp() * 0.85;
                    }
                }
            }
            if with_snare && beat % 2 == 1 {
                let start = (bt * sr as f64) as usize;
                let len = (0.04 * sr as f64) as usize;
                for i in 0..len {
                    if start + i < total {
                        let t = i as f32 / sr as f32;
                        let snap =
                            (2.0 * PI * 2600.0 * t).sin() + 0.6 * (2.0 * PI * 4200.0 * t).sin();
                        pcm[start + i] += snap * (-t * 55.0).exp() * 0.45;
                    }
                }
            }
            beat += 1;
        }
        let mut last = LiveAudioMetrics::default();
        for (idx, chunk) in pcm.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            last = analyzer.process_samples_ex(chunk, 1.0, false, 0.65, 0.45, now);
        }
        last
    }

    #[test]
    fn tempogram_bpm_handles_long_ring_buffers_and_multi_genre_rhythms() {
        let sr = 48_000u32;
        // >20 beats (~11s) at 124 BPM: would fail on old VecDeque::as_slices wrap bug
        let m_house = synth_beat_stream(sr, 11.5, 124.0, false, true);
        let bpm_house = m_house.estimated_bpm.expect("124 BPM house should lock");
        assert!(
            (bpm_house - 124.0).abs() <= 4.0,
            "expected ~124 BPM, got {bpm_house}"
        );
        assert!(m_house.tempo_confidence > 0.25);

        // Syncopated 95 BPM Hip-Hop pattern (kick + off-beat + snare)
        let m_hiphop = synth_beat_stream(sr, 11.5, 95.0, true, true);
        let bpm_hiphop = m_hiphop.estimated_bpm.expect("95 BPM hip-hop should lock");
        assert!(
            (bpm_hiphop - 95.0).abs() <= 6.0 || (bpm_hiphop - 190.0).abs() <= 8.0,
            "expected ~95 BPM octave match, got {bpm_hiphop}"
        );

        // 174 BPM DnB pattern (fast double-time kick + crisp snare)
        let m_dnb = synth_beat_stream(sr, 10.5, 174.0, false, true);
        let bpm_dnb = m_dnb.estimated_bpm.expect("174 BPM DnB should lock");
        assert!(
            (bpm_dnb - 174.0).abs() <= 8.0 || (bpm_dnb - 87.0).abs() <= 6.0,
            "expected ~174 BPM (or 87 half-time), got {bpm_dnb}"
        );
    }

    #[test]
    fn dt_invariant_smoothing_across_chunk_sizes_and_sample_rates() {
        let mut a64_44 = LiveAudioAnalyzer::new(44_100);
        let mut a2048_44 = LiveAudioAnalyzer::new(44_100);
        let mut a64_48 = LiveAudioAnalyzer::new(48_000);
        let mut a2048_48 = LiveAudioAnalyzer::new(48_000);

        let build_audio = |sr: u32| -> Vec<f32> {
            let total = (1.5 * sr as f64) as usize;
            let mut pcm = vec![0.0f32; total];
            for (i, sample) in pcm.iter_mut().enumerate() {
                let t = i as f32 / sr as f32;
                let env = if (t % 0.5) < 0.08 { 0.9 } else { 0.18 };
                *sample = (2.0 * PI * 80.0 * t).sin() * env + 0.15 * (2.0 * PI * 900.0 * t).sin();
            }
            pcm
        };

        let feed = |analyzer: &mut LiveAudioAnalyzer,
                    pcm: &[f32],
                    chunk_len: usize,
                    sr: u32|
         -> (LiveAudioMetrics, usize) {
            let mut last = LiveAudioMetrics::default();
            let mut kicks = 0usize;
            for (idx, chunk) in pcm.chunks(chunk_len).enumerate() {
                let now = (idx * chunk_len + chunk.len()) as f64 / sr as f64;
                last = analyzer.process_samples_ex(chunk, 1.0, false, 0.50, 0.35, now);
                if last.kick_triggered {
                    kicks += 1;
                }
            }
            (last, kicks)
        };

        let pcm44 = build_audio(44_100);
        let pcm48 = build_audio(48_000);
        let (m64_44, k64_44) = feed(&mut a64_44, &pcm44, 64, 44_100);
        let (m2048_44, k2048_44) = feed(&mut a2048_44, &pcm44, 2048, 44_100);
        let (m64_48, k64_48) = feed(&mut a64_48, &pcm48, 64, 48_000);
        let (m2048_48, k2048_48) = feed(&mut a2048_48, &pcm48, 2048, 48_000);

        assert!(
            (m64_44.rms_level - m2048_44.rms_level).abs() < 0.04
                && (m64_44.bass_energy - m2048_44.bass_energy).abs() < 0.05,
            "44.1kHz chunk-size variance too large: 64={:?} vs 2048={:?}",
            m64_44,
            m2048_44
        );
        assert!(
            (m64_48.rms_level - m2048_48.rms_level).abs() < 0.04
                && (m64_48.bass_energy - m2048_48.bass_energy).abs() < 0.05
                && (m64_44.rms_level - m64_48.rms_level).abs() < 0.06,
            "48kHz / cross-rate variance too large: 44k={:?}, 48k_64={:?}, 48k_2048={:?}",
            m64_44,
            m64_48,
            m2048_48
        );
        assert!(
            (k64_44 as i32 - k2048_44 as i32).abs() <= 1
                && (k64_48 as i32 - k2048_48 as i32).abs() <= 1,
            "transient counts should remain consistent across buffer sizes: 44k=({k64_44},{k2048_44}), 48k=({k64_48},{k2048_48})"
        );
    }

    #[test]
    fn decoupled_cooldown_catches_fast_174bpm_breakbeats_at_low_reaction_speed() {
        let sr = 48_000u32;
        let mut analyzer = LiveAudioAnalyzer::new(sr);
        let beat_interval = 60.0 / 174.0; // ~0.3448s per beat -> 0.172s eighth-note breakbeat hits
        let total = (2.2 * sr as f64) as usize;
        let mut pcm = vec![0.0f32; total];
        for hit in 0..8 {
            let start = ((0.2 + (hit as f64) * (beat_interval * 0.5)) * sr as f64) as usize;
            let len = (0.045 * sr as f64) as usize;
            for i in 0..len {
                if start + i < total {
                    let t = i as f32 / sr as f32;
                    pcm[start + i] += (2.0 * PI * 70.0 * t).sin() * (-t * 45.0).exp() * 0.9;
                }
            }
        }
        let mut kicks = 0usize;
        for (idx, chunk) in pcm.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            if analyzer
                .process_samples_ex(chunk, 1.0, false, 0.55, 0.10, now)
                .kick_triggered
            {
                kicks += 1;
            }
        }
        assert!(
            kicks >= 6,
            "reaction_speed=0.10 must still catch 172ms 174 BPM breakbeat hits, caught {kicks}/8"
        );
    }

    #[test]
    fn p90_self_normalized_threshold_handles_quiet_acoustic_and_compressed_edm() {
        let sr = 48_000u32;
        // 1. Quiet acoustic kick + ambient room bed at default sensitivity=0.50 (with auto_gain=false)
        let mut acoustic = LiveAudioAnalyzer::new(sr);
        let total = (2.5 * sr as f64) as usize;
        let mut pcm_quiet = vec![0.0f32; total];
        for (i, sample) in pcm_quiet.iter_mut().enumerate() {
            let t = i as f32 / sr as f32;
            *sample = 0.015 * (2.0 * PI * 180.0 * t).sin();
        }
        for hit in 0..4 {
            let start = ((0.3 + (hit as f64) * 0.5) * sr as f64) as usize;
            let len = (0.06 * sr as f64) as usize;
            for i in 0..len {
                if start + i < total {
                    let t = i as f32 / sr as f32;
                    pcm_quiet[start + i] += (2.0 * PI * 72.0 * t).sin() * (-t * 34.0).exp() * 0.18;
                }
            }
        }
        let mut acoustic_kicks = 0usize;
        for (idx, chunk) in pcm_quiet.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            if acoustic
                .process_samples_ex(chunk, 1.0, false, 0.50, 0.35, now)
                .kick_triggered
            {
                acoustic_kicks += 1;
            }
        }
        assert!(
            acoustic_kicks >= 3,
            "default sensitivity=0.50 must detect quiet acoustic kicks, got {acoustic_kicks}"
        );

        // 2. Continuous compressed EDM bass tone with zero kick transients -> should NOT spam kicks
        let mut continuous = LiveAudioAnalyzer::new(sr);
        let mut pcm_flat = vec![0.0f32; total];
        for (i, sample) in pcm_flat.iter_mut().enumerate() {
            let t = i as f32 / sr as f32;
            *sample = 0.60 * (2.0 * PI * 65.0 * t).sin() + 0.20 * (2.0 * PI * 130.0 * t).sin();
        }
        let mut false_kicks = 0usize;
        for (idx, chunk) in pcm_flat.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            if continuous
                .process_samples_ex(chunk, 1.0, false, 0.50, 0.35, now)
                .kick_triggered
            {
                false_kicks += 1;
            }
        }
        assert!(
            false_kicks <= 1,
            "steady compressed bass drone should not trigger continuous kicks (only optional initial onset), got {false_kicks}"
        );
    }

    #[test]
    fn non_finite_samples_do_not_poison_analyzer_energy_or_quantizer() {
        let sr = 48_000u32;
        let mut analyzer = LiveAudioAnalyzer::new(sr);

        // Inject NaN, +Inf, and -Inf samples into a chunk
        let mut poisoned = vec![0.25f32; 512];
        poisoned[10] = f32::NAN;
        poisoned[100] = f32::INFINITY;
        poisoned[200] = f32::NEG_INFINITY;
        let m_bad = analyzer.process_samples_ex(&poisoned, 1.0, true, 0.55, 0.35, 0.02);
        assert!(m_bad.rms_level.is_finite());
        assert!(m_bad.bass_energy.is_finite());
        assert!(m_bad.mid_energy.is_finite());
        assert!(m_bad.high_energy.is_finite());
        assert!(m_bad.kick_pulse.is_finite());
        assert!(m_bad.snare_pulse.is_finite());

        // Subsequent clean audio must produce finite, non-zero envelopes (IIR state unpoisoned)
        let mut clean = vec![0.0f32; 1024];
        for (i, sample) in clean.iter_mut().enumerate() {
            let t = i as f32 / sr as f32;
            *sample = 0.6 * (2.0 * PI * 80.0 * t).sin();
        }
        let mut m_clean = LiveAudioMetrics::default();
        for step in 1..=6 {
            let now = 0.02 + (step as f64) * (1024.0 / sr as f64);
            m_clean = analyzer.process_samples_ex(&clean, 1.0, true, 0.55, 0.35, now);
        }
        assert!(m_clean.rms_level.is_finite() && m_clean.rms_level > 0.05);
        assert!(m_clean.bass_energy.is_finite() && m_clean.bass_energy > 0.05);
        assert!(m_clean.mid_energy.is_finite());
        assert!(m_clean.high_energy.is_finite());

        // Energy estimator must also stay finite when given NaN/Inf inputs
        let mut est = crate::audio::energy::MusicEnergyEstimator::new();
        let r_bad = est.update_with_context(
            f32::NAN,
            f32::INFINITY,
            f32::NEG_INFINITY,
            f32::NAN,
            false,
            false,
            f32::NAN,
            0.1,
            Default::default(),
        );
        assert!(r_bad.raw_energy.is_finite());
        assert!(r_bad.normalized_energy.is_finite());
        let r_ok = est.update_with_context(
            0.5,
            0.6,
            0.4,
            0.3,
            true,
            false,
            0.8,
            0.2,
            Default::default(),
        );
        assert!(r_ok.raw_energy.is_finite() && r_ok.raw_energy > 0.1);
        assert!(r_ok.normalized_energy.is_finite());

        // Quantizer safely maps NaN/Inf to 0
        assert_eq!(
            crate::mixer::quantizer::quantize_value_u8(f32::NAN, 2.2, 0, 255, false),
            0
        );
        assert_eq!(
            crate::mixer::quantizer::quantize_value_u8(f32::INFINITY, 2.2, 0, 255, false),
            0
        );
    }

    #[test]
    fn phase_offset_and_dsp_delay_lead_reported_beat_phase_and_bar_downbeat_tracks_beat_one() {
        let sr = 48_000u32;
        let mut a0 = LiveAudioAnalyzer::new(sr);
        assert!(
            a0.dsp_group_delay_sec() > 0.025 && a0.dsp_group_delay_sec() < 0.050,
            "expected ~32ms DSP group delay at 48kHz, got {}",
            a0.dsp_group_delay_sec()
        );

        // Synthesize 120 BPM (0.5s/beat) 4/4 track for 10s (20 beats = 5 bars):
        // Beat 1: strong kick + mid chord attack + high crash
        // Beats 2 & 4: crisp snare
        // Beat 3: kick only
        let total_sec = 10.0f64;
        let total_samples = (total_sec * sr as f64) as usize;
        let mut pcm = vec![0.0f32; total_samples];
        for beat in 0..20usize {
            let start = ((beat as f64) * 0.5 * (sr as f64)) as usize;
            let slot = beat % 4;
            let len = (0.14 * sr as f64) as usize;
            for i in 0..len {
                if start + i >= total_samples {
                    break;
                }
                let t = (i as f32) / (sr as f32);
                match slot {
                    0 => {
                        // Beat 1: heavy kick + mid chord change + crash shimmer
                        let kick = (2.0 * PI * 65.0 * t).sin() * (-t * 28.0).exp() * 0.85;
                        let chord_freq = if (beat / 4) % 2 == 0 { 440.0 } else { 587.33 };
                        let chord = ((2.0 * PI * chord_freq * t).sin()
                            + 0.7 * (2.0 * PI * (chord_freq * 1.25) * t).sin())
                            * (-t * 10.0).exp()
                            * 0.35;
                        let crash = (2.0 * PI * 5200.0 * t).sin() * (-t * 18.0).exp() * 0.25;
                        pcm[start + i] += kick + chord + crash;
                    }
                    1 | 3 => {
                        // Beats 2 & 4: bright snare/clap
                        let noise_tone = ((2.0 * PI * 2800.0 * t).sin()
                            + (2.0 * PI * 4100.0 * t).sin()
                            + (2.0 * PI * 6300.0 * t).sin())
                            * (-t * 45.0).exp()
                            * 0.45;
                        pcm[start + i] += noise_tone;
                    }
                    2 => {
                        // Beat 3: kick only
                        let kick = (2.0 * PI * 65.0 * t).sin() * (-t * 32.0).exp() * 0.65;
                        pcm[start + i] += kick;
                    }
                    _ => {}
                }
            }
        }

        let mut a_lead = LiveAudioAnalyzer::new(sr);
        a_lead.set_phase_offset_ms(50.0); // +50ms = +0.10 beats at 120 BPM

        let mut last_m0 = LiveAudioMetrics::default();
        let mut last_m_lead = LiveAudioMetrics::default();
        for (idx, chunk) in pcm.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / (sr as f64);
            last_m0 = a0.process_samples_ex(chunk, 1.0, false, 0.55, 0.35, now);
            last_m_lead = a_lead.process_samples_ex(chunk, 1.0, false, 0.55, 0.35, now);
        }

        assert!(last_m0.estimated_bpm.is_some());
        assert!(last_m0.tempo_confidence >= 0.40);
        // +50ms lead at 120 BPM should advance beat_phase by ~0.10 beats (mod 1.0)
        let phase_diff = (last_m_lead.beat_phase - last_m0.beat_phase).rem_euclid(1.0);
        assert!(
            (phase_diff - 0.10).abs() < 0.025,
            "expected +50ms lead to advance beat_phase by ~0.10 beats, got {phase_diff} (m0={}, m_lead={})",
            last_m0.beat_phase,
            last_m_lead.beat_phase
        );
        // Downbeat tracker must lock onto the structured 4/4 bar
        assert!(
            last_m0.downbeat_confidence >= 0.40,
            "expected confident downbeat lock on structured 4/4 track, got {}",
            last_m0.downbeat_confidence
        );
    }

    #[test]
    fn dense_full_mix_with_continuous_pads_and_groove_jitter_locks_confidently() {
        let sr = 48_000u32;
        let mut analyzer = LiveAudioAnalyzer::new(sr);
        let bpm = 128.0f32;
        let beat_sec = 60.0 / bpm as f64;
        let total_sec = 7.0f64;
        let total_samples = (total_sec * sr as f64) as usize;
        let mut pcm = vec![0.0f32; total_samples];

        // Dense continuous mid-band supersaw/pad + 16th-note hi-hats + kicks/snares with +/-12ms jitter
        let mut rng: u32 = 0x1234_5678;
        for (i, sample) in pcm.iter_mut().enumerate() {
            let t = i as f32 / sr as f32;
            // Rich continuous mid/harmonic bed (300-1800 Hz) that previously flooded mid_excess
            let pad = 0.20 * (2.0 * PI * 330.0 * t).sin()
                + 0.16 * (2.0 * PI * 495.0 * t).sin()
                + 0.14 * (2.0 * PI * 660.0 * t).sin()
                + 0.10 * (2.0 * PI * 1120.0 * t).sin()
                + 0.08 * (2.0 * PI * 1580.0 * t).sin() * (0.6 + 0.4 * (2.0 * PI * 3.5 * t).sin());
            *sample = pad;
        }
        let mut beat = 0usize;
        loop {
            rng = rng.wrapping_mul(1664525).wrapping_add(1013904223);
            let jitter_sec = (((rng >> 16) as f64 / 65535.0) - 0.5) * 0.024; // +/-12ms
            let bt = (beat as f64) * beat_sec + jitter_sec;
            if bt >= total_sec - 0.1 {
                break;
            }
            if bt >= 0.0 {
                let start = (bt * sr as f64) as usize;
                let len = (0.08 * sr as f64) as usize;
                for i in 0..len {
                    if start + i < total_samples {
                        let t = i as f32 / sr as f32;
                        pcm[start + i] += (2.0 * PI * 65.0 * t).sin() * (-t * 28.0).exp() * 0.60;
                    }
                }
                if beat % 2 == 1 {
                    let len = (0.045 * sr as f64) as usize;
                    for i in 0..len {
                        if start + i < total_samples {
                            let t = i as f32 / sr as f32;
                            pcm[start + i] += ((2.0 * PI * 2700.0 * t).sin()
                                + (2.0 * PI * 4400.0 * t).sin())
                                * (-t * 48.0).exp()
                                * 0.25;
                        }
                    }
                }
            }
            // Off-beat 8th/16th hi-hat chatter
            for sub in 1..4usize {
                let ht = (beat as f64 + (sub as f64) * 0.25) * beat_sec;
                if ht >= total_sec - 0.05 {
                    break;
                }
                let start = (ht * sr as f64) as usize;
                let len = (0.018 * sr as f64) as usize;
                for i in 0..len {
                    if start + i < total_samples {
                        let t = i as f32 / sr as f32;
                        pcm[start + i] += (2.0 * PI * 7500.0 * t).sin() * (-t * 140.0).exp() * 0.16;
                    }
                }
            }
            beat += 1;
        }

        let mut last = LiveAudioMetrics::default();
        for (idx, chunk) in pcm.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            last = analyzer.process_samples_ex(chunk, 1.0, true, 0.55, 0.35, now);
        }
        let est = last.estimated_bpm.expect("dense mix should lock BPM");
        assert!(
            (est - 128.0).abs() <= 4.0,
            "expected ~128 BPM on dense full mix, got {est}"
        );
        assert!(
            last.tempo_confidence >= TEMPO_LOCK_CONFIDENCE,
            "dense full mix must exceed TEMPO_LOCK_CONFIDENCE ({TEMPO_LOCK_CONFIDENCE}), got {}",
            last.tempo_confidence
        );
    }

    #[test]
    fn seamless_tempo_change_adapts_within_three_seconds_without_silence() {
        let sr = 48_000u32;
        let mut analyzer = LiveAudioAnalyzer::new(sr);

        let build_segment = |bpm: f32, dur_sec: f64| -> Vec<f32> {
            let beat_sec = 60.0 / bpm as f64;
            let total = (dur_sec * sr as f64) as usize;
            let mut pcm = vec![0.0f32; total];
            let mut beat = 0usize;
            loop {
                let bt = (beat as f64) * beat_sec;
                if bt >= dur_sec - 0.05 {
                    break;
                }
                let start = (bt * sr as f64) as usize;
                let len = (0.07 * sr as f64) as usize;
                for i in 0..len {
                    if start + i < total {
                        let t = i as f32 / sr as f32;
                        pcm[start + i] += (2.0 * PI * 68.0 * t).sin() * (-t * 32.0).exp() * 0.85;
                    }
                }
                if beat % 2 == 1 {
                    let len = (0.04 * sr as f64) as usize;
                    for i in 0..len {
                        if start + i < total {
                            let t = i as f32 / sr as f32;
                            pcm[start + i] +=
                                (2.0 * PI * 3200.0 * t).sin() * (-t * 50.0).exp() * 0.35;
                        }
                    }
                }
                beat += 1;
            }
            pcm
        };

        // 6s at 118 BPM followed immediately (zero silence) by 4s at 146 BPM, then 4s at 96 BPM
        let mut pcm = build_segment(118.0, 6.0);
        let switch1_sec = 6.0;
        pcm.extend(build_segment(146.0, 4.0));
        let switch2_sec = 10.0;
        pcm.extend(build_segment(96.0, 4.0));

        let mut bpm_before_switch1 = None;
        let mut bpm_3s_after_switch1 = None;
        let mut bpm_3s_after_switch2 = None;

        for (idx, chunk) in pcm.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            // Use low default-ish reaction_speed = 0.25 to prove BPM tracking is not sluggish
            let m = analyzer.process_samples_ex(chunk, 1.0, true, 0.55, 0.25, now);
            if (now - (switch1_sec - 0.05)).abs() < 0.02 {
                bpm_before_switch1 = m.estimated_bpm;
            }
            if (now - (switch1_sec + 3.0)).abs() < 0.02 {
                bpm_3s_after_switch1 = m.estimated_bpm;
            }
            if (now - (switch2_sec + 3.0)).abs() < 0.02 {
                bpm_3s_after_switch2 = m.estimated_bpm;
            }
        }

        let b0 = bpm_before_switch1.expect("should lock 118 BPM");
        let b1 = bpm_3s_after_switch1.expect("should adapt to 146 BPM within 3s");
        let b2 = bpm_3s_after_switch2.expect("should adapt to 96 BPM within 3s");
        assert!((b0 - 118.0).abs() <= 4.0, "expected ~118 BPM, got {b0}");
        assert!(
            (b1 - 146.0).abs() <= 5.0,
            "expected fast convergence to ~146 BPM within 3s, got {b1}"
        );
        assert!(
            (b2 - 96.0).abs() <= 5.0,
            "expected fast convergence to ~96 BPM within 3s, got {b2}"
        );
    }

    #[test]
    fn beatless_ambient_pad_stays_below_tempo_lock_confidence() {
        let sr = 48_000u32;
        let mut analyzer = LiveAudioAnalyzer::new(sr);
        let total = (6.0 * sr as f64) as usize;
        let mut pcm = vec![0.0f32; total];
        for (i, sample) in pcm.iter_mut().enumerate() {
            let t = i as f32 / sr as f32;
            let swell = 0.5 + 0.4 * (2.0 * PI * 0.17 * t).sin();
            *sample = swell
                * (0.25 * (2.0 * PI * 220.0 * t).sin()
                    + 0.18 * (2.0 * PI * 329.6 * t).sin()
                    + 0.12 * (2.0 * PI * 440.0 * t).sin());
        }
        let mut max_conf = 0.0f32;
        for (idx, chunk) in pcm.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            let m = analyzer.process_samples_ex(chunk, 1.0, true, 0.55, 0.35, now);
            if now > 2.0 {
                max_conf = max_conf.max(m.tempo_confidence);
            }
        }
        assert!(
            max_conf < TEMPO_LOCK_CONFIDENCE,
            "beatless ambient pad must not false-lock tempo (max_conf={max_conf})"
        );
    }

    #[test]
    fn quiet_half_time_breakdown_preserves_full_bpm_octave_and_sparse_intro_promotes() {
        let sr = 48_000u32;

        let synth_section = |bpm: f32, dur_sec: f64, every_n_beats: usize, amp: f32| -> Vec<f32> {
            let beat_sec = 60.0 / bpm as f64;
            let total = (dur_sec * sr as f64) as usize;
            let mut pcm = vec![0.0f32; total];
            let mut beat = 0usize;
            loop {
                let bt = (beat as f64) * beat_sec;
                if bt >= dur_sec - 0.05 {
                    break;
                }
                if beat % every_n_beats == 0 {
                    let start = (bt * sr as f64) as usize;
                    let len = (0.08 * sr as f64) as usize;
                    for i in 0..len {
                        if start + i < total {
                            let t = i as f32 / sr as f32;
                            pcm[start + i] += (2.0 * PI * 68.0 * t).sin() * (-t * 28.0).exp() * amp;
                        }
                    }
                }
                beat += 1;
            }
            pcm
        };

        // Case 1: Full 128 BPM groove (5s) -> quiet half-time breakdown (6s, pulses only every 2 beats)
        let mut a1 = LiveAudioAnalyzer::new(sr);
        let mut pcm1 = synth_section(128.0, 5.0, 1, 0.85);
        pcm1.extend(synth_section(128.0, 6.0, 2, 0.25));
        let mut bpm_after_groove = None;
        let mut min_bpm_in_breakdown = f32::INFINITY;
        for (idx, chunk) in pcm1.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            let m = a1.process_samples_ex(chunk, 1.0, true, 0.55, 0.35, now);
            if (now - 4.95).abs() < 0.02 {
                bpm_after_groove = m.estimated_bpm;
            }
            if now >= 5.5 {
                if let Some(b) = m.estimated_bpm {
                    min_bpm_in_breakdown = min_bpm_in_breakdown.min(b);
                }
            }
        }
        let locked = bpm_after_groove.expect("should lock 128 BPM in groove");
        assert!(
            (locked - 128.0).abs() <= 4.0,
            "expected ~128 BPM, got {locked}"
        );
        assert!(
            min_bpm_in_breakdown >= 120.0,
            "quiet half-time breakdown must not drop to ~64 BPM (min_bpm={min_bpm_in_breakdown})"
        );

        // Case 2: Sparse half-time intro (4.5s, 64 BPM pulses) -> full 128 BPM drums enter (5s)
        let mut a2 = LiveAudioAnalyzer::new(sr);
        let mut pcm2 = synth_section(128.0, 4.5, 2, 0.30);
        pcm2.extend(synth_section(128.0, 5.0, 1, 0.85));
        let mut last2 = LiveAudioMetrics::default();
        for (idx, chunk) in pcm2.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            last2 = a2.process_samples_ex(chunk, 1.0, true, 0.55, 0.35, now);
        }
        let promoted = last2
            .estimated_bpm
            .expect("should promote to 128 BPM when full beat enters");
        assert!(
            (promoted - 128.0).abs() <= 4.0,
            "expected promotion from 64 BPM intro to ~128 BPM, got {promoted}"
        );
    }

    #[test]
    fn high_bpm_190_and_200_songs_detect_full_tempo_without_halving_and_preserve_100bpm_with_hihats(
    ) {
        let sr = 48_000u32;

        // 1. 190 BPM 4-on-the-floor + snare on beats 2 & 4 (hardstyle/hardcore)
        let m190 = synth_beat_stream(sr, 9.0, 190.0, false, true);
        let bpm190 = m190.estimated_bpm.expect("190 BPM track should lock");
        assert!(
            (bpm190 - 190.0).abs() <= 5.0,
            "190 BPM track must lock at full ~190 BPM instead of ~95 half-time (got {bpm190})"
        );

        // 2. 200 BPM 4-on-the-floor + snare on beats 2 & 4 (uptempo/hardcore)
        let m200 = synth_beat_stream(sr, 9.0, 200.0, false, true);
        let bpm200 = m200.estimated_bpm.expect("200 BPM track should lock");
        assert!(
            (bpm200 - 200.0).abs() <= 5.0,
            "200 BPM track must lock at full ~200 BPM instead of ~100 half-time (got {bpm200})"
        );

        // 3. 195 BPM rock/punk (alternating kick on 1/3, snare on 2/4 — no kick on beats 2/4)
        let mut a195 = LiveAudioAnalyzer::new(sr);
        let beat_195 = 60.0 / 195.0;
        let total_195 = (9.0 * sr as f64) as usize;
        let mut pcm_195 = vec![0.0f32; total_195];
        let mut b = 0usize;
        loop {
            let bt = (b as f64) * beat_195;
            if bt >= 8.9 {
                break;
            }
            let start = (bt * sr as f64) as usize;
            if b % 2 == 0 {
                let len = (0.065 * sr as f64) as usize;
                for i in 0..len {
                    if start + i < total_195 {
                        let t = i as f32 / sr as f32;
                        pcm_195[start + i] +=
                            (2.0 * PI * 68.0 * t).sin() * (-t * 36.0).exp() * 0.85;
                    }
                }
            } else {
                let len = (0.045 * sr as f64) as usize;
                for i in 0..len {
                    if start + i < total_195 {
                        let t = i as f32 / sr as f32;
                        let snap = (2.0 * PI * 900.0 * t).sin()
                            + (2.0 * PI * 2600.0 * t).sin()
                            + 0.7 * (2.0 * PI * 4200.0 * t).sin();
                        pcm_195[start + i] += snap * (-t * 50.0).exp() * 0.45;
                    }
                }
            }
            b += 1;
        }
        let mut last195 = LiveAudioMetrics::default();
        for (idx, chunk) in pcm_195.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            last195 = a195.process_samples_ex(chunk, 1.0, false, 0.55, 0.35, now);
        }
        let bpm195 = last195
            .estimated_bpm
            .expect("195 BPM rock/punk should lock");
        assert!(
            (bpm195 - 195.0).abs() <= 5.0,
            "195 BPM alternating kick-snare track must lock at ~195 BPM (got {bpm195})"
        );

        // 4. 200 BPM sparse half-time intro (100 BPM) -> full 200 BPM drop -> quiet 100 BPM breakdown
        let synth_kicks = |bpm: f32, dur_sec: f64, every_n: usize, amp: f32| -> Vec<f32> {
            let bs = 60.0 / bpm as f64;
            let total = (dur_sec * sr as f64) as usize;
            let mut pcm = vec![0.0f32; total];
            let mut beat = 0usize;
            loop {
                let bt = (beat as f64) * bs;
                if bt >= dur_sec - 0.05 {
                    break;
                }
                if beat % every_n == 0 {
                    let start = (bt * sr as f64) as usize;
                    let len = (0.065 * sr as f64) as usize;
                    for i in 0..len {
                        if start + i < total {
                            let t = i as f32 / sr as f32;
                            pcm[start + i] += (2.0 * PI * 68.0 * t).sin() * (-t * 34.0).exp() * amp;
                        }
                    }
                }
                beat += 1;
            }
            pcm
        };
        let mut a_trans = LiveAudioAnalyzer::new(sr);
        let mut pcm_trans = synth_kicks(200.0, 4.5, 2, 0.35);
        pcm_trans.extend(synth_kicks(200.0, 5.5, 1, 0.85));
        pcm_trans.extend(synth_kicks(200.0, 5.5, 2, 0.28));
        let mut bpm_after_drop = None;
        let mut min_bpm_breakdown = f32::INFINITY;
        for (idx, chunk) in pcm_trans.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            let m = a_trans.process_samples_ex(chunk, 1.0, true, 0.55, 0.35, now);
            if (now - 9.9).abs() < 0.02 {
                bpm_after_drop = m.estimated_bpm;
            }
            if now >= 10.5 {
                if let Some(est) = m.estimated_bpm {
                    min_bpm_breakdown = min_bpm_breakdown.min(est);
                }
            }
        }
        let drop_bpm = bpm_after_drop.expect("should promote from 100 BPM intro to 200 BPM drop");
        assert!(
            (drop_bpm - 200.0).abs() <= 5.0,
            "sparse 100 BPM intro must promote to ~200 BPM on full drop (got {drop_bpm})"
        );
        assert!(
            min_bpm_breakdown >= 190.0,
            "locked 200 BPM track must stay at full octave during quiet breakdown (min={min_bpm_breakdown})"
        );

        // 5. True 100 BPM pop/rock WITH steady 8th-note hi-hats must NOT falsely double to 200 BPM
        let mut a100 = LiveAudioAnalyzer::new(sr);
        let beat_100 = 60.0 / 100.0;
        let total_100 = (9.0 * sr as f64) as usize;
        let mut pcm_100 = vec![0.0f32; total_100];
        let mut beat = 0usize;
        loop {
            let bt = (beat as f64) * beat_100;
            if bt >= 8.9 {
                break;
            }
            let start = (bt * sr as f64) as usize;
            let klen = (0.075 * sr as f64) as usize;
            for i in 0..klen {
                if start + i < total_100 {
                    let t = i as f32 / sr as f32;
                    pcm_100[start + i] += (2.0 * PI * 65.0 * t).sin() * (-t * 30.0).exp() * 0.85;
                }
            }
            if beat % 2 == 1 {
                let slen = (0.045 * sr as f64) as usize;
                for i in 0..slen {
                    if start + i < total_100 {
                        let t = i as f32 / sr as f32;
                        pcm_100[start + i] += ((2.0 * PI * 2700.0 * t).sin()
                            + (2.0 * PI * 4300.0 * t).sin())
                            * (-t * 50.0).exp()
                            * 0.38;
                    }
                }
            }
            // Off-beat 8th-note hi-hat
            let ht = bt + 0.5 * beat_100;
            if ht < 8.9 {
                let hstart = (ht * sr as f64) as usize;
                let hlen = (0.018 * sr as f64) as usize;
                for i in 0..hlen {
                    if hstart + i < total_100 {
                        let t = i as f32 / sr as f32;
                        pcm_100[hstart + i] +=
                            (2.0 * PI * 7600.0 * t).sin() * (-t * 140.0).exp() * 0.22;
                    }
                }
            }
            beat += 1;
        }
        let mut last100 = LiveAudioMetrics::default();
        for (idx, chunk) in pcm_100.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            last100 = a100.process_samples_ex(chunk, 1.0, false, 0.55, 0.35, now);
        }
        let bpm100 = last100.estimated_bpm.expect("100 BPM track should lock");
        assert!(
            (bpm100 - 100.0).abs() <= 4.0,
            "true 100 BPM track with 8th-note hi-hats must stay at ~100 BPM (got {bpm100})"
        );
    }

    #[test]
    fn metal_170bpm_with_distorted_guitars_and_backbeat_snare_locks_full_tempo_while_85bpm_ballad_stays_85(
    ) {
        let sr = 48_000u32;

        // 1. 170 BPM metal: continuous distorted guitar wall + 8th-note double-kick (340 hits/min)
        //    + loud snare crack on beats 2 & 4 (every 706 ms = 85 BPM)
        let mut a_dk = LiveAudioAnalyzer::new(sr);
        let beat_170 = 60.0 / 170.0;
        let total = (9.0 * sr as f64) as usize;
        let mut pcm_dk = vec![0.0f32; total];
        for (i, sample) in pcm_dk.iter_mut().enumerate() {
            let t = i as f32 / sr as f32;
            // Saturated distorted power-chord guitar wall (220-2600 Hz harmonics)
            let raw_g = 0.28 * (2.0 * PI * 146.8 * t).sin()
                + 0.24 * (2.0 * PI * 220.0 * t).sin()
                + 0.18 * (2.0 * PI * 293.6 * t).sin();
            *sample = (raw_g * 3.0).tanh() * 0.22;
        }
        let mut half_beat = 0usize;
        loop {
            let ht = (half_beat as f64) * (beat_170 * 0.5);
            if ht >= 8.9 {
                break;
            }
            let start = (ht * sr as f64) as usize;
            // Tight double-kick on every 8th note (176 ms)
            let klen = (0.045 * sr as f64) as usize;
            for i in 0..klen {
                if start + i < total {
                    let t = i as f32 / sr as f32;
                    pcm_dk[start + i] += (2.0 * PI * 68.0 * t).sin() * (-t * 48.0).exp() * 0.65;
                }
            }
            // Loud snare + crash on beats 2 & 4 (every 4 eighth-notes = 85 BPM)
            if half_beat % 4 == 2 {
                let slen = (0.055 * sr as f64) as usize;
                for i in 0..slen {
                    if start + i < total {
                        let t = i as f32 / sr as f32;
                        let snap = (2.0 * PI * 950.0 * t).sin()
                            + (2.0 * PI * 2400.0 * t).sin()
                            + (2.0 * PI * 4800.0 * t).sin();
                        pcm_dk[start + i] += snap * (-t * 36.0).exp() * 0.55;
                    }
                }
            }
            half_beat += 1;
        }
        let mut last_dk = LiveAudioMetrics::default();
        for (idx, chunk) in pcm_dk.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            last_dk = a_dk.process_samples_ex(chunk, 1.0, true, 0.55, 0.35, now);
        }
        let bpm_dk = last_dk
            .estimated_bpm
            .expect("170 BPM double-kick metal should lock");
        assert!(
            (bpm_dk - 170.0).abs() <= 5.0,
            "170 BPM double-kick metal must lock at ~170 BPM instead of ~85 half-time (got {bpm_dk})"
        );

        // 2. 170 BPM thrash/metalcore: distorted guitar wall + asymmetric kick (1,3) & loud snare (2,4)
        let mut a_thrash = LiveAudioAnalyzer::new(sr);
        let mut pcm_thrash = vec![0.0f32; total];
        for (i, sample) in pcm_thrash.iter_mut().enumerate() {
            let t = i as f32 / sr as f32;
            let raw_g = 0.25 * (2.0 * PI * 164.8 * t).sin() + 0.20 * (2.0 * PI * 246.9 * t).sin();
            *sample = (raw_g * 3.0).tanh() * 0.20;
        }
        let mut beat = 0usize;
        loop {
            let bt = (beat as f64) * beat_170;
            if bt >= 8.9 {
                break;
            }
            let start = (bt * sr as f64) as usize;
            if beat % 2 == 0 {
                let klen = (0.055 * sr as f64) as usize;
                for i in 0..klen {
                    if start + i < total {
                        let t = i as f32 / sr as f32;
                        pcm_thrash[start + i] +=
                            (2.0 * PI * 68.0 * t).sin() * (-t * 42.0).exp() * 0.70;
                    }
                }
            } else {
                let slen = (0.050 * sr as f64) as usize;
                for i in 0..slen {
                    if start + i < total {
                        let t = i as f32 / sr as f32;
                        let snap = (2.0 * PI * 900.0 * t).sin()
                            + (2.0 * PI * 2500.0 * t).sin()
                            + (2.0 * PI * 5100.0 * t).sin();
                        pcm_thrash[start + i] += snap * (-t * 38.0).exp() * 0.58;
                    }
                }
            }
            beat += 1;
        }
        let mut last_thrash = LiveAudioMetrics::default();
        for (idx, chunk) in pcm_thrash.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            last_thrash = a_thrash.process_samples_ex(chunk, 1.0, true, 0.55, 0.35, now);
        }
        let bpm_thrash = last_thrash
            .estimated_bpm
            .expect("170 BPM thrash metal should lock");
        assert!(
            (bpm_thrash - 170.0).abs() <= 5.0,
            "170 BPM alternating kick/snare metal must lock at ~170 BPM instead of ~85 (got {bpm_thrash})"
        );

        // 3. Genuine 85 BPM slow ballad with soft 8th-note hi-hats must NOT falsely double to 170 BPM
        let mut a85 = LiveAudioAnalyzer::new(sr);
        let beat_85 = 60.0 / 85.0;
        let mut pcm_85 = vec![0.0f32; total];
        let mut b85 = 0usize;
        loop {
            let bt = (b85 as f64) * beat_85;
            if bt >= 8.9 {
                break;
            }
            let start = (bt * sr as f64) as usize;
            let klen = (0.08 * sr as f64) as usize;
            for i in 0..klen {
                if start + i < total {
                    let t = i as f32 / sr as f32;
                    pcm_85[start + i] += (2.0 * PI * 64.0 * t).sin() * (-t * 28.0).exp() * 0.85;
                }
            }
            if b85 % 2 == 1 {
                let slen = (0.045 * sr as f64) as usize;
                for i in 0..slen {
                    if start + i < total {
                        let t = i as f32 / sr as f32;
                        pcm_85[start + i] += ((2.0 * PI * 2700.0 * t).sin()
                            + (2.0 * PI * 4200.0 * t).sin())
                            * (-t * 48.0).exp()
                            * 0.36;
                    }
                }
            }
            let ht = bt + 0.5 * beat_85;
            if ht < 8.9 {
                let hstart = (ht * sr as f64) as usize;
                let hlen = (0.016 * sr as f64) as usize;
                for i in 0..hlen {
                    if hstart + i < total {
                        let t = i as f32 / sr as f32;
                        pcm_85[hstart + i] +=
                            (2.0 * PI * 7600.0 * t).sin() * (-t * 150.0).exp() * 0.16;
                    }
                }
            }
            b85 += 1;
        }
        let mut last85 = LiveAudioMetrics::default();
        for (idx, chunk) in pcm_85.chunks(512).enumerate() {
            let now = ((idx + 1) * 512) as f64 / sr as f64;
            last85 = a85.process_samples_ex(chunk, 1.0, false, 0.55, 0.35, now);
        }
        let bpm85 = last85.estimated_bpm.expect("85 BPM ballad should lock");
        assert!(
            (bpm85 - 85.0).abs() <= 4.0,
            "genuine 85 BPM ballad with soft 8th-note hi-hats must stay at ~85 BPM (got {bpm85})"
        );
    }

    #[test]
    fn linux_monitor_device_name_detection() {
        assert!(is_linux_monitor_device_name(
            "alsa_output.pci-0000_00_1f.3.analog-stereo.monitor"
        ));
        assert!(is_linux_monitor_device_name(
            "Monitor of Built-in Audio Analog Stereo"
        ));
        assert!(is_linux_monitor_device_name("hw:CARD=Loopback,DEV=0"));
        assert!(is_linux_monitor_device_name("snd_aloop_capture"));

        assert!(!is_linux_monitor_device_name(""));
        assert!(!is_linux_monitor_device_name("default"));
        assert!(!is_linux_monitor_device_name("pipewire"));
        assert!(!is_linux_monitor_device_name(
            "alsa_input.usb-Focusrite_Scarlett_2i2.analog-stereo"
        ));
    }

    #[test]
    fn parse_pactl_monitor_sources_extracts_unique_monitors() {
        let sample = "\
42\talsa_output.pci-0000_00_1f.3.analog-stereo.monitor\tPipeWire\ts32le 2ch 48000Hz\tRUNNING
43\talsa_input.pci-0000_00_1f.3.analog-stereo\tPipeWire\ts32le 2ch 48000Hz\tSUSPENDED
44\talsa_output.usb-Focusrite_2i2.analog-stereo.monitor\tPipeWire\tfloat32le 2ch 48000Hz\tIDLE
45\talsa_output.pci-0000_00_1f.3.analog-stereo.monitor\tPipeWire\ts32le 2ch 48000Hz\tRUNNING

malformed_single_col
";
        let monitors = parse_pactl_monitor_sources(sample);
        assert_eq!(
            monitors,
            vec![
                "alsa_output.pci-0000_00_1f.3.analog-stereo.monitor".to_string(),
                "alsa_output.usb-Focusrite_2i2.analog-stereo.monitor".to_string(),
            ]
        );
    }

    #[test]
    fn select_linux_loopback_candidate_indices_prefers_exact_then_monitor_then_pipewire() {
        let devices = vec![
            "default".to_string(),
            "alsa_input.mic".to_string(),
            "pipewire".to_string(),
            "alsa_output.speakers.monitor".to_string(),
            "pulse".to_string(),
        ];

        // No explicit request: monitor first, then pipewire/pulse bridges, then remaining
        assert_eq!(
            select_linux_loopback_candidate_indices(&devices, None),
            vec![3, 2, 4, 0, 1]
        );

        // Explicit request present in ALSA list takes highest priority
        assert_eq!(
            select_linux_loopback_candidate_indices(&devices, Some("pulse")),
            vec![4, 3, 2, 0, 1]
        );

        // Explicit pactl monitor name not in ALSA list still prioritizes ALSA monitors and pipewire/pulse
        assert_eq!(
            select_linux_loopback_candidate_indices(&devices, Some("alsa_output.hdmi.monitor")),
            vec![3, 2, 4, 0, 1]
        );
    }

    #[test]
    fn parse_pactl_default_sink_handles_both_formats() {
        assert_eq!(
            parse_pactl_default_sink("alsa_output.pci-0000_00_1f.3.analog-stereo\n"),
            Some("alsa_output.pci-0000_00_1f.3.analog-stereo".to_string())
        );
        let info = "Server Name: PulseAudio (on PipeWire 1.0.5)\nDefault Sink: alsa_output.speakers\nDefault Source: alsa_input.mic\n";
        assert_eq!(
            parse_pactl_default_sink(info),
            Some("alsa_output.speakers".to_string())
        );
        assert_eq!(parse_pactl_default_sink("   \n"), None);
    }

    #[test]
    fn resolve_linux_pulse_monitor_source_selects_requested_or_default() {
        let monitors = vec![
            "alsa_output.hdmi.monitor".to_string(),
            "alsa_output.speakers.monitor".to_string(),
        ];
        // System Default Output [Loopback] prefers default sink monitor over first listed monitor
        assert_eq!(
            resolve_linux_pulse_monitor_source(
                None,
                Some("alsa_output.speakers.monitor"),
                &monitors
            ),
            Some("alsa_output.speakers.monitor".to_string())
        );
        // Falls back to first discovered monitor if default sink is unknown
        assert_eq!(
            resolve_linux_pulse_monitor_source(None, None, &monitors),
            Some("alsa_output.hdmi.monitor".to_string())
        );
        // Explicit monitor source selection
        assert_eq!(
            resolve_linux_pulse_monitor_source(
                Some("alsa_output.hdmi.monitor"),
                Some("alsa_output.speakers.monitor"),
                &monitors
            ),
            Some("alsa_output.hdmi.monitor".to_string())
        );
        // Explicit non-monitor ALSA device returns None to allow cpal fallback
        assert_eq!(
            resolve_linux_pulse_monitor_source(
                Some("hw:CARD=Loopback,DEV=0"),
                Some("alsa_output.speakers.monitor"),
                &monitors
            ),
            None
        );
    }

    #[test]
    fn spectrum_bands_separate_low_and_high_frequency_tones_cleanly() {
        let sr = 48_000u32;
        let mut a_low = LiveAudioAnalyzer::new(sr);
        let mut a_high = LiveAudioAnalyzer::new(sr);
        let mut m_low = LiveAudioMetrics::default();
        let mut m_high = LiveAudioMetrics::default();
        let chunk_n = 1024usize;
        for step in 0..8 {
            let mut buf_low = vec![0.0f32; chunk_n];
            let mut buf_high = vec![0.0f32; chunk_n];
            for i in 0..chunk_n {
                let t = ((step * chunk_n + i) as f32) / (sr as f32);
                buf_low[i] = 0.6 * (2.0 * std::f32::consts::PI * 80.0 * t).sin();
                buf_high[i] = 0.6 * (2.0 * std::f32::consts::PI * 4_500.0 * t).sin();
            }
            let now = ((step + 1) * chunk_n) as f64 / (sr as f64);
            m_low = a_low.process_samples_ex(&buf_low, 1.0, false, 0.55, 0.35, now);
            m_high = a_high.process_samples_ex(&buf_high, 1.0, false, 0.55, 0.35, now);
        }
        assert_eq!(m_low.spectrum_bands.len(), SPECTRUM_BANDS);
        let low_bass: f32 = m_low.spectrum_bands[0..6].iter().copied().sum();
        let low_treb: f32 = m_low.spectrum_bands[16..24].iter().copied().sum();
        assert!(
            low_bass > low_treb * 2.0,
            "80 Hz tone should peak in low bands: bass={low_bass}, treb={low_treb}"
        );

        let hi_bass: f32 = m_high.spectrum_bands[0..6].iter().copied().sum();
        let hi_treb: f32 = m_high.spectrum_bands[16..24].iter().copied().sum();
        assert!(
            hi_treb > hi_bass * 2.0,
            "4.5 kHz tone should peak in high bands: bass={hi_bass}, treb={hi_treb}"
        );
    }
}
