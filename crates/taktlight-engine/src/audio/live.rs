use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use arc_swap::ArcSwap;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::{Deserialize, Serialize};

use super::energy::{EnergyEstimatorConfig, EnergyTier, MusicEnergyEstimator};
use super::{build_hann_window, fft_in_place, Complex, FFT_SIZE};

const LIVE_HOP_SAMPLES: usize = 256;
const FLUX_HISTORY_LEN: usize = 24;
const KICK_REFRACTORY_SEC: f64 = 0.14;
const SNARE_REFRACTORY_SEC: f64 = 0.12;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioInputDeviceInfo {
    pub name: String,
    pub is_loopback: bool,
    pub is_default: bool,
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
    pub sensitivity: f32,
    #[serde(default = "default_reaction_speed")]
    pub reaction_speed: f32,
    pub beat_sync_enabled: bool,
    pub kick_flash_enabled: bool,
    pub dimmer_mod_depth: f32,
    pub fx_speed_mod_depth: f32,
}

impl Default for LiveAudioConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            device_name: None,
            loopback: false,
            gain: 1.0,
            sensitivity: 0.55,
            reaction_speed: default_reaction_speed(),
            beat_sync_enabled: false,
            kick_flash_enabled: false,
            dimmer_mod_depth: 0.0,
            fx_speed_mod_depth: 0.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
pub struct LiveAudioMetrics {
    pub rms_level: f32,
    pub peak_level: f32,
    pub bass_energy: f32,
    pub high_energy: f32,
    pub kick_triggered: bool,
    pub snare_triggered: bool,
    pub kick_pulse: f32,
    pub snare_pulse: f32,
    pub estimated_bpm: Option<f32>,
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
}

/// Real-time dual-band FFT / spectral-flux transient detector and RMS envelope follower.
pub struct LiveAudioAnalyzer {
    sample_rate: u32,
    window: [f32; FFT_SIZE],
    ring: [f32; FFT_SIZE],
    ring_pos: usize,
    samples_since_hop: usize,
    prev_mags: [f32; FFT_SIZE / 2],
    low_flux_hist: VecDeque<f32>,
    high_flux_hist: VecDeque<f32>,
    last_kick_sec: f64,
    last_snare_sec: f64,
    kick_times_sec: VecDeque<f64>,
    rms_smooth: f32,
    kick_pulse: f32,
    snare_pulse: f32,
    bass_energy: f32,
    high_energy: f32,
    estimated_bpm: Option<f32>,
    energy_estimator: MusicEnergyEstimator,
}

impl LiveAudioAnalyzer {
    pub fn new(sample_rate: u32) -> Self {
        Self {
            sample_rate: sample_rate.max(8_000),
            window: build_hann_window(),
            ring: [0.0; FFT_SIZE],
            ring_pos: 0,
            samples_since_hop: 0,
            prev_mags: [0.0; FFT_SIZE / 2],
            low_flux_hist: VecDeque::with_capacity(FLUX_HISTORY_LEN + 1),
            high_flux_hist: VecDeque::with_capacity(FLUX_HISTORY_LEN + 1),
            last_kick_sec: -10.0,
            last_snare_sec: -10.0,
            kick_times_sec: VecDeque::with_capacity(16),
            rms_smooth: 0.0,
            kick_pulse: 0.0,
            snare_pulse: 0.0,
            bass_energy: 0.0,
            high_energy: 0.0,
            estimated_bpm: None,
            energy_estimator: MusicEnergyEstimator::new(),
        }
    }

    pub fn set_sample_rate(&mut self, sample_rate: u32) {
        let clamped = sample_rate.max(8_000);
        if self.sample_rate != clamped {
            self.sample_rate = clamped;
            self.prev_mags.fill(0.0);
            self.low_flux_hist.clear();
            self.high_flux_hist.clear();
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
        self.process_samples_with_speed(mono_samples, gain, sensitivity, 0.35, now_sec)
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
        if mono_samples.is_empty() {
            let last_e = self.energy_estimator.last_reading();
            return LiveAudioMetrics {
                rms_level: self.rms_smooth,
                peak_level: self.rms_smooth,
                bass_energy: self.bass_energy,
                high_energy: self.high_energy,
                kick_triggered: false,
                snare_triggered: false,
                kick_pulse: self.kick_pulse,
                snare_pulse: self.snare_pulse,
                estimated_bpm: self.estimated_bpm,
                raw_energy: last_e.raw_energy,
                normalized_energy: last_e.normalized_energy,
                onset_density: last_e.onset_density,
                energy_tier: last_e.tier,
                pulse_regularity: last_e.pulse_regularity,
                spectral_brightness: last_e.spectral_brightness,
                sub_sustain: last_e.sub_sustain,
            };
        }

        let g = gain.clamp(0.05, 8.0);
        let sens = sensitivity.clamp(0.0, 1.0);
        let speed = reaction_speed.clamp(0.05, 1.0);
        let mut sum_sq = 0.0f32;
        let mut peak = 0.0f32;
        let mut kick_triggered = false;
        let mut snare_triggered = false;

        let sr = self.sample_rate as f64;
        let chunk_dur = (mono_samples.len() as f64) / sr;
        let start_sec = (now_sec - chunk_dur).max(0.0);

        for (i, &raw) in mono_samples.iter().enumerate() {
            let s = (raw * g).clamp(-4.0, 4.0);
            sum_sq += s * s;
            let abs_s = s.abs();
            if abs_s > peak {
                peak = abs_s;
            }

            self.ring[self.ring_pos] = s;
            self.ring_pos = (self.ring_pos + 1) % FFT_SIZE;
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

        let rms_raw = (sum_sq / (mono_samples.len() as f32)).sqrt().clamp(0.0, 1.0);
        let attack_alpha = 0.08 + speed * 0.42;
        let release_alpha = 0.03 + speed * 0.18;
        let alpha = if rms_raw > self.rms_smooth {
            attack_alpha
        } else {
            release_alpha
        };
        self.rms_smooth = self.rms_smooth + alpha * (rms_raw - self.rms_smooth);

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
        let high_clamped = self.high_energy.clamp(0.0, 1.0);
        let energy_reading = self.energy_estimator.update(
            rms_clamped,
            bass_clamped,
            high_clamped,
            kick_triggered,
            snare_triggered,
            now_sec,
            EnergyEstimatorConfig::default(),
        );

        LiveAudioMetrics {
            rms_level: rms_clamped,
            peak_level: peak.clamp(0.0, 1.0),
            bass_energy: bass_clamped,
            high_energy: high_clamped,
            kick_triggered,
            snare_triggered,
            kick_pulse: self.kick_pulse,
            snare_pulse: self.snare_pulse,
            estimated_bpm: self.estimated_bpm,
            raw_energy: energy_reading.raw_energy,
            normalized_energy: energy_reading.normalized_energy,
            onset_density: energy_reading.onset_density,
            energy_tier: energy_reading.tier,
            pulse_regularity: energy_reading.pulse_regularity,
            spectral_brightness: energy_reading.spectral_brightness,
            sub_sustain: energy_reading.sub_sustain,
        }
    }

    fn evaluate_fft_hop(
        &mut self,
        sensitivity: f32,
        reaction_speed: f32,
        hop_t_sec: f64,
    ) -> (bool, bool) {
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
        let low_lo = ((35.0 / hz_per_bin).floor() as usize).clamp(1, FFT_SIZE / 2 - 1);
        let low_hi = ((180.0 / hz_per_bin).ceil() as usize).clamp(low_lo + 1, FFT_SIZE / 2 - 1);
        let high_lo = ((1800.0 / hz_per_bin).floor() as usize).clamp(low_hi + 1, FFT_SIZE / 2 - 1);
        let high_hi = ((6500.0 / hz_per_bin).ceil() as usize).clamp(high_lo + 1, FFT_SIZE / 2 - 1);

        let mut low_flux = 0.0f32;
        let mut high_flux = 0.0f32;
        let mut low_mag_sum = 0.0f32;
        let mut high_mag_sum = 0.0f32;

        for bin in 1..(FFT_SIZE / 2) {
            let mag = (buf[bin].re * buf[bin].re + buf[bin].im * buf[bin].im).sqrt()
                / (FFT_SIZE as f32 * 0.25);
            let diff = (mag - self.prev_mags[bin]).max(0.0);
            self.prev_mags[bin] = mag;

            if bin >= low_lo && bin <= low_hi {
                low_flux += diff;
                low_mag_sum += mag;
            } else if bin >= high_lo && bin <= high_hi {
                high_flux += diff;
                high_mag_sum += mag;
            }
        }

        let low_bins = (low_hi - low_lo + 1) as f32;
        let high_bins = (high_hi - high_lo + 1) as f32;
        let bass_inst = (low_mag_sum / low_bins * 2.5).clamp(0.0, 1.0);
        let high_inst = (high_mag_sum / high_bins * 8.0).clamp(0.0, 1.0);
        let bass_alpha = if bass_inst > self.bass_energy { 0.45 } else { 0.12 };
        let high_alpha = if high_inst > self.high_energy { 0.45 } else { 0.12 };
        self.bass_energy = (self.bass_energy + bass_alpha * (bass_inst - self.bass_energy)).clamp(0.0, 1.0);
        self.high_energy = (self.high_energy + high_alpha * (high_inst - self.high_energy)).clamp(0.0, 1.0);

        let low_mean = if self.low_flux_hist.is_empty() {
            0.0
        } else {
            self.low_flux_hist.iter().sum::<f32>() / (self.low_flux_hist.len() as f32)
        };
        let high_mean = if self.high_flux_hist.is_empty() {
            0.0
        } else {
            self.high_flux_hist.iter().sum::<f32>() / (self.high_flux_hist.len() as f32)
        };

        // Higher sensitivity lowers the adaptive multiplier and floor;
        // lower reaction_speed increases refractory cooldown so double-kicks/fills don't chatter.
        let mult = 2.6 - sensitivity * 1.4; // 2.6 at sens=0.0 -> 1.2 at sens=1.0
        let low_floor = 0.12 - sensitivity * 0.09;
        let high_floor = 0.10 - sensitivity * 0.07;
        let kick_cooldown = KICK_REFRACTORY_SEC + ((1.0 - reaction_speed) as f64) * 0.24;
        let snare_cooldown = SNARE_REFRACTORY_SEC + ((1.0 - reaction_speed) as f64) * 0.20;

        let kick_hit = low_flux > (low_mean * mult).max(low_floor)
            && (hop_t_sec - self.last_kick_sec) >= kick_cooldown;
        let snare_hit = high_flux > (high_mean * mult).max(high_floor)
            && (hop_t_sec - self.last_snare_sec) >= snare_cooldown;

        if self.low_flux_hist.len() >= FLUX_HISTORY_LEN {
            self.low_flux_hist.pop_front();
        }
        self.low_flux_hist.push_back(low_flux);

        if self.high_flux_hist.len() >= FLUX_HISTORY_LEN {
            self.high_flux_hist.pop_front();
        }
        self.high_flux_hist.push_back(high_flux);

        if kick_hit {
            self.last_kick_sec = hop_t_sec;
            self.record_kick_for_bpm(hop_t_sec, reaction_speed);
        }
        if snare_hit {
            self.last_snare_sec = hop_t_sec;
        }

        (kick_hit, snare_hit)
    }

    fn record_kick_for_bpm(&mut self, kick_t_sec: f64, reaction_speed: f32) {
        if let Some(&prev) = self.kick_times_sec.back() {
            if (kick_t_sec - prev) > 2.5 || kick_t_sec < prev {
                self.kick_times_sec.clear();
            }
        }
        self.kick_times_sec.push_back(kick_t_sec);
        while self.kick_times_sec.len() > 10 {
            self.kick_times_sec.pop_front();
        }
        if self.kick_times_sec.len() >= 3 {
            let mut intervals = Vec::with_capacity(self.kick_times_sec.len() - 1);
            for w in self.kick_times_sec.as_slices().0.windows(2) {
                let dt = w[1] - w[0];
                if (0.2..=1.5).contains(&dt) {
                    intervals.push(dt);
                }
            }
            if intervals.is_empty() {
                // Handle VecDeque wrap-around safely
                let vec: Vec<f64> = self.kick_times_sec.iter().copied().collect();
                for w in vec.windows(2) {
                    let dt = w[1] - w[0];
                    if (0.2..=1.5).contains(&dt) {
                        intervals.push(dt);
                    }
                }
            }
            if !intervals.is_empty() {
                intervals.sort_by(|a, b| a.total_cmp(b));
                let median = intervals[intervals.len() / 2];
                let raw_bpm = (60.0 / median) as f32;
                let mut folded = raw_bpm;
                while folded < 70.0 {
                    folded *= 2.0;
                }
                while folded > 180.0 {
                    folded *= 0.5;
                }
                let target_bpm = folded.clamp(40.0, 240.0);
                self.estimated_bpm = Some(match self.estimated_bpm {
                    Some(prev) => {
                        let bpm_alpha = 0.08 + reaction_speed.clamp(0.05, 1.0) * 0.37;
                        prev + bpm_alpha * (target_bpm - prev)
                    }
                    None => target_bpm,
                });
            }
        }
    }
}

/// Enumerates host audio capture devices (plus Windows WASAPI loopback output devices).
pub fn list_audio_input_devices() -> Vec<AudioInputDeviceInfo> {
    let host = cpal::default_host();
    let default_in_name = host
        .default_input_device()
        .and_then(|d| d.name().ok());
    let mut devices = Vec::new();

    if let Ok(inputs) = host.input_devices() {
        for dev in inputs {
            if let Ok(name) = dev.name() {
                let is_default = default_in_name.as_deref() == Some(name.as_str());
                devices.push(AudioInputDeviceInfo {
                    name,
                    is_loopback: false,
                    is_default,
                });
            }
        }
    }

    // On Windows (WASAPI), output devices can be opened as loopback input streams via cpal.
    #[cfg(target_os = "windows")]
    {
        let default_out_name = host
            .default_output_device()
            .and_then(|d| d.name().ok());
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

    devices
}

pub type LiveAudioMetricsCallback = Arc<dyn Fn(LiveAudioMetrics) + Send + Sync>;

pub struct LiveAudioCapture {
    stop_flag: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
    config: Arc<ArcSwap<LiveAudioConfig>>,
    metrics: Arc<ArcSwap<LiveAudioMetrics>>,
    active_device: Option<String>,
    last_error: Option<String>,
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
            active_device: None,
            last_error: None,
        }
    }

    pub fn config(&self) -> LiveAudioConfig {
        (**self.config.load()).clone()
    }

    pub fn shared_config(&self) -> Arc<ArcSwap<LiveAudioConfig>> {
        Arc::clone(&self.config)
    }

    pub fn metrics(&self) -> LiveAudioMetrics {
        **self.metrics.load()
    }

    pub fn active_device(&self) -> Option<&str> {
        self.active_device.as_deref()
    }

    pub fn last_error(&self) -> Option<&str> {
        self.last_error.as_deref()
    }

    pub fn update_config_only(&self, cfg: LiveAudioConfig) {
        self.config.store(Arc::new(cfg));
    }

    pub fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
        self.active_device = None;
        self.metrics.store(Arc::new(LiveAudioMetrics::default()));
    }

    pub fn start(
        &mut self,
        cfg: LiveAudioConfig,
        on_metrics: LiveAudioMetricsCallback,
    ) -> Result<String, String> {
        self.stop();
        self.config.store(Arc::new(cfg.clone()));

        let stop_flag = Arc::new(AtomicBool::new(false));
        self.stop_flag = Arc::clone(&stop_flag);
        let shared_cfg = Arc::clone(&self.config);
        let shared_metrics = Arc::clone(&self.metrics);

        let (tx, rx) = std::sync::mpsc::channel::<Result<String, String>>();

        let handle = std::thread::Builder::new()
            .name("taktlight-live-audio".into())
            .spawn(move || {
                let host = cpal::default_host();
                let device = if cfg.loopback {
                    #[cfg(target_os = "windows")]
                    {
                        if let Some(ref target) = cfg.device_name {
                            host.output_devices()
                                .ok()
                                .and_then(|mut it| it.find(|d| d.name().ok().as_deref() == Some(target.as_str())))
                                .or_else(|| host.default_output_device())
                        } else {
                            host.default_output_device()
                        }
                    }
                    #[cfg(not(target_os = "windows"))]
                    {
                        host.default_input_device()
                    }
                } else if let Some(ref target) = cfg.device_name {
                    host.input_devices()
                        .ok()
                        .and_then(|mut it| it.find(|d| d.name().ok().as_deref() == Some(target.as_str())))
                        .or_else(|| host.default_input_device())
                } else {
                    host.default_input_device()
                };

                let Some(device) = device else {
                    let _ = tx.send(Err("No audio input device available".to_string()));
                    return;
                };

                let resolved_name = device.name().unwrap_or_else(|_| "Default Audio Input".into());
                let supported = if cfg.loopback {
                    device
                        .default_output_config()
                        .or_else(|_| device.default_input_config())
                } else {
                    device.default_input_config()
                };
                let Ok(supported_cfg) = supported else {
                    let _ = tx.send(Err(format!(
                        "Failed to query audio config for '{resolved_name}'"
                    )));
                    return;
                };

                let sample_rate = supported_cfg.sample_rate().0;
                let channels = supported_cfg.channels() as usize;
                let sample_format = supported_cfg.sample_format();
                let stream_cfg: cpal::StreamConfig = supported_cfg.into();

                let analyzer = Arc::new(parking_lot::Mutex::new(LiveAudioAnalyzer::new(sample_rate)));
                let epoch = Instant::now();

                let build_stream = || -> Result<cpal::Stream, String> {
                    let err_fn = |err| {
                        let _ = err;
                    };
                    match sample_format {
                        cpal::SampleFormat::F32 => {
                            let analyzer = Arc::clone(&analyzer);
                            let shared_cfg = Arc::clone(&shared_cfg);
                            let shared_metrics = Arc::clone(&shared_metrics);
                            let on_metrics = Arc::clone(&on_metrics);
                            device
                                .build_input_stream(
                                    &stream_cfg,
                                    move |data: &[f32], _| {
                                        process_interleaved_f32(
                                            data,
                                            channels,
                                            &analyzer,
                                            &shared_cfg,
                                            &shared_metrics,
                                            &on_metrics,
                                            epoch.elapsed().as_secs_f64(),
                                        );
                                    },
                                    err_fn,
                                    None,
                                )
                                .map_err(|e| e.to_string())
                        }
                        cpal::SampleFormat::I16 => {
                            let analyzer = Arc::clone(&analyzer);
                            let shared_cfg = Arc::clone(&shared_cfg);
                            let shared_metrics = Arc::clone(&shared_metrics);
                            let on_metrics = Arc::clone(&on_metrics);
                            device
                                .build_input_stream(
                                    &stream_cfg,
                                    move |data: &[i16], _| {
                                        let mono: Vec<f32> = data
                                            .chunks(channels.max(1))
                                            .map(|frame| {
                                                let sum: f32 = frame
                                                    .iter()
                                                    .map(|&s| (s as f32) / 32768.0)
                                                    .sum();
                                                sum / (frame.len() as f32)
                                            })
                                            .collect();
                                        let c = shared_cfg.load();
                                        let m = analyzer.lock().process_samples_with_speed(
                                            &mono,
                                            c.gain,
                                            c.sensitivity,
                                            c.reaction_speed,
                                            epoch.elapsed().as_secs_f64(),
                                        );
                                        shared_metrics.store(Arc::new(m));
                                        on_metrics(m);
                                    },
                                    err_fn,
                                    None,
                                )
                                .map_err(|e| e.to_string())
                        }
                        cpal::SampleFormat::U16 => {
                            let analyzer = Arc::clone(&analyzer);
                            let shared_cfg = Arc::clone(&shared_cfg);
                            let shared_metrics = Arc::clone(&shared_metrics);
                            let on_metrics = Arc::clone(&on_metrics);
                            device
                                .build_input_stream(
                                    &stream_cfg,
                                    move |data: &[u16], _| {
                                        let mono: Vec<f32> = data
                                            .chunks(channels.max(1))
                                            .map(|frame| {
                                                let sum: f32 = frame
                                                    .iter()
                                                    .map(|&s| ((s as f32) - 32768.0) / 32768.0)
                                                    .sum();
                                                sum / (frame.len() as f32)
                                            })
                                            .collect();
                                        let c = shared_cfg.load();
                                        let m = analyzer.lock().process_samples_with_speed(
                                            &mono,
                                            c.gain,
                                            c.sensitivity,
                                            c.reaction_speed,
                                            epoch.elapsed().as_secs_f64(),
                                        );
                                        shared_metrics.store(Arc::new(m));
                                        on_metrics(m);
                                    },
                                    err_fn,
                                    None,
                                )
                                .map_err(|e| e.to_string())
                        }
                        other => Err(format!("Unsupported sample format: {other:?}")),
                    }
                };

                let stream = match build_stream() {
                    Ok(s) => s,
                    Err(e) => {
                        let _ = tx.send(Err(format!(
                            "Failed to build audio capture stream on '{resolved_name}': {e}"
                        )));
                        return;
                    }
                };

                if let Err(e) = stream.play() {
                    let _ = tx.send(Err(format!(
                        "Failed to start audio capture stream on '{resolved_name}': {e}"
                    )));
                    return;
                }

                let _ = tx.send(Ok(resolved_name));
                while !stop_flag.load(Ordering::Relaxed) {
                    std::thread::sleep(Duration::from_millis(25));
                }
                drop(stream);
            })
            .map_err(|e| format!("Failed to spawn live audio thread: {e}"))?;

        match rx.recv_timeout(Duration::from_secs(3)) {
            Ok(Ok(name)) => {
                self.worker = Some(handle);
                self.active_device = Some(name.clone());
                self.last_error = None;
                Ok(name)
            }
            Ok(Err(err)) => {
                let _ = handle.join();
                self.last_error = Some(err.clone());
                Err(err)
            }
            Err(_) => {
                self.stop_flag.store(true, Ordering::SeqCst);
                let _ = handle.join();
                let err = "Timed out initializing live audio capture".to_string();
                self.last_error = Some(err.clone());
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

fn process_interleaved_f32(
    data: &[f32],
    channels: usize,
    analyzer: &parking_lot::Mutex<LiveAudioAnalyzer>,
    shared_cfg: &ArcSwap<LiveAudioConfig>,
    shared_metrics: &ArcSwap<LiveAudioMetrics>,
    on_metrics: &LiveAudioMetricsCallback,
    now_sec: f64,
) {
    let ch = channels.max(1);
    let mut mono = Vec::with_capacity(data.len() / ch);
    for frame in data.chunks(ch) {
        let sum: f32 = frame.iter().copied().sum();
        mono.push(sum / (frame.len() as f32));
    }
    let cfg = shared_cfg.load();
    let metrics = analyzer.lock().process_samples_with_speed(
        &mono,
        cfg.gain,
        cfg.sensitivity,
        cfg.reaction_speed,
        now_sec,
    );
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
        assert!(
            (est - 120.0).abs() < 8.0,
            "expected ~120 BPM, got {est}"
        );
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

        // Double-kick separated by 0.20s: fast (cooldown ~0.14s) triggers both;
        // slow (cooldown ~0.36s) suppresses the rapid second hit.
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
            if slow_k.process_samples_with_speed(chunk, 1.0, 0.75, 0.1, now_sec).kick_triggered {
                slow_hits += 1;
            }
            if fast_k.process_samples_with_speed(chunk, 1.0, 0.75, 1.0, now_sec).kick_triggered {
                fast_hits += 1;
            }
        }
        assert_eq!(slow_hits, 1, "slow reaction should ignore rapid 0.20s double-kick");
        assert!(fast_hits >= 2, "fast reaction should catch both hits, got {fast_hits}");
    }
}
