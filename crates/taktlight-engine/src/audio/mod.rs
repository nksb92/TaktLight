pub mod auto_zones;
pub mod autopilot;
pub mod energy;
pub mod live;
pub mod track_energy;

use std::collections::{HashMap, VecDeque};
use std::f32::consts::PI;
use std::sync::OnceLock;

use arc_swap::ArcSwap;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const STREAM_CHUNK_FRAMES: usize = 4096;
pub const FFT_SIZE: usize = 1024;
pub const LOW_DECIMATION_FACTOR: usize = 4;
pub const LOW_HOP_SAMPLES: usize = 64;
pub const HIGH_HOP_SAMPLES: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransientBand {
    Kick,
    Snare,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TransientMarker {
    pub time_sec: f64,
    pub band: TransientBand,
    pub strength: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct WaveformPeak {
    pub min: f32,
    pub max: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
pub struct WaveformBandPeak {
    pub low: f32,
    pub mid: f32,
    pub high: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AudioAnalysisResult {
    pub sha256: String,
    pub sample_rate: u32,
    pub duration_sec: f64,
    pub estimated_bpm: f32,
    pub grid_offset_sec: f64,
    pub transients: Vec<TransientMarker>,
    pub waveform_peaks: Vec<WaveformPeak>,
    #[serde(default)]
    pub waveform_band_peaks: Vec<WaveformBandPeak>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioCallbackSnapshot {
    pub samples_played: u64,
    pub sample_rate: u32,
    pub callback_instant_ns: u64,
    pub buffer_duration_ns: u64,
    pub is_playing: bool,
}

pub trait AudioClock: Send + Sync {
    fn timeline_time_sec(&self, now_ns: u64, latency_offset_ms: f64) -> Option<f64>;
}

pub fn evaluate_interpolated_clock_sec(
    snap: &AudioCallbackSnapshot,
    now_ns: u64,
    latency_offset_ms: f64,
) -> Option<f64> {
    if snap.sample_rate == 0 {
        return None;
    }
    let base_sec = (snap.samples_played as f64) / (snap.sample_rate as f64);
    let elapsed_clamped_sec = if snap.is_playing {
        let dt_ns = now_ns.saturating_sub(snap.callback_instant_ns);
        let clamped_ns = dt_ns.min(snap.buffer_duration_ns);
        (clamped_ns as f64) * 1e-9
    } else {
        0.0
    };
    let raw_sec = base_sec + elapsed_clamped_sec + (latency_offset_ms / 1000.0);
    Some(raw_sec.max(0.0))
}

#[derive(Debug, Default)]
pub struct InterpolatedAudioClock {
    snapshot: ArcSwap<Option<AudioCallbackSnapshot>>,
}

impl InterpolatedAudioClock {
    pub fn new() -> Self {
        Self {
            snapshot: ArcSwap::from_pointee(None),
        }
    }

    pub fn publish(&self, snapshot: Option<AudioCallbackSnapshot>) {
        self.snapshot.store(std::sync::Arc::new(snapshot));
    }

    pub fn latest_snapshot(&self) -> Option<AudioCallbackSnapshot> {
        **self.snapshot.load()
    }
}

impl AudioClock for InterpolatedAudioClock {
    fn timeline_time_sec(&self, now_ns: u64, latency_offset_ms: f64) -> Option<f64> {
        let guard = self.snapshot.load();
        guard
            .as_ref()
            .as_ref()
            .and_then(|snap| evaluate_interpolated_clock_sec(snap, now_ns, latency_offset_ms))
    }
}

#[derive(Debug, Default)]
pub struct MockAudioClock {
    inner: InterpolatedAudioClock,
}

impl MockAudioClock {
    pub fn new() -> Self {
        Self {
            inner: InterpolatedAudioClock::new(),
        }
    }

    pub fn set_snapshot(&self, snapshot: Option<AudioCallbackSnapshot>) {
        self.inner.publish(snapshot);
    }
}

impl AudioClock for MockAudioClock {
    fn timeline_time_sec(&self, now_ns: u64, latency_offset_ms: f64) -> Option<f64> {
        self.inner.timeline_time_sec(now_ns, latency_offset_ms)
    }
}

#[derive(Debug, Clone, Default)]
pub struct AudioAnalysisCache {
    entries: HashMap<String, AudioAnalysisResult>,
    entries_order: VecDeque<String>,
    pub cache_hits: u64,
    track_energy_entries: HashMap<String, track_energy::TrackEnergyAnalysis>,
    track_energy_order: VecDeque<String>,
    pub track_energy_cache_hits: u64,
}

impl AudioAnalysisCache {
    pub fn new() -> Self {
        Self::default()
    }

    fn key(sha256: &str, transient_sensitivity: f32) -> String {
        let clamped_q = (transient_sensitivity.clamp(0.0, 1.0) * 1000.0).round() as u32;
        format!("{sha256}:{clamped_q}")
    }

    pub fn get(&mut self, sha256: &str, transient_sensitivity: f32) -> Option<AudioAnalysisResult> {
        let key = Self::key(sha256, transient_sensitivity);
        if let Some(hit) = self.entries.get(&key).cloned() {
            self.cache_hits += 1;
            return Some(hit);
        }
        None
    }

    pub fn insert(&mut self, transient_sensitivity: f32, result: AudioAnalysisResult) {
        const MAX_AUDIO_CACHE_ENTRIES: usize = 32;
        let key = Self::key(&result.sha256, transient_sensitivity);
        if !self.entries.contains_key(&key) {
            while self.entries_order.len() >= MAX_AUDIO_CACHE_ENTRIES {
                if let Some(oldest) = self.entries_order.pop_front() {
                    self.entries.remove(&oldest);
                }
            }
            self.entries_order.push_back(key.clone());
        }
        self.entries.insert(key, result);
    }

    pub fn get_track_energy(
        &mut self,
        cache_key: &str,
    ) -> Option<track_energy::TrackEnergyAnalysis> {
        if let Some(hit) = self.track_energy_entries.get(cache_key).cloned() {
            self.track_energy_cache_hits += 1;
            return Some(hit);
        }
        None
    }

    pub fn insert_track_energy(&mut self, analysis: track_energy::TrackEnergyAnalysis) {
        const MAX_TRACK_ENERGY_ENTRIES: usize = 8;
        let key = analysis.cache_key.clone();
        if !self.track_energy_entries.contains_key(&key) {
            while self.track_energy_order.len() >= MAX_TRACK_ENERGY_ENTRIES {
                if let Some(oldest) = self.track_energy_order.pop_front() {
                    self.track_energy_entries.remove(&oldest);
                }
            }
            self.track_energy_order.push_back(key.clone());
        }
        self.track_energy_entries.insert(key, analysis);
    }
}

pub fn compute_sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

#[derive(Clone, Copy)]
pub(crate) struct Complex {
    pub(crate) re: f32,
    pub(crate) im: f32,
}

const HALF_FFT_SIZE: usize = FFT_SIZE / 2;

struct FftTables {
    bitrev_full: [u16; FFT_SIZE],
    twiddles_full: Vec<Complex>, // packed by stage: len=2 (1), len=4 (2), ..., len=1024 (512) => 1023 total
    bitrev_half: [u16; HALF_FFT_SIZE],
    twiddles_half: Vec<Complex>, // len=2..=512 => 511 total
    r2c_twiddles: [Complex; HALF_FFT_SIZE / 2], // W_N^k for k in 0..256
}

fn fft_tables() -> &'static FftTables {
    static TABLES: OnceLock<FftTables> = OnceLock::new();
    TABLES.get_or_init(|| {
        let mut bitrev_full = [0u16; FFT_SIZE];
        let mut j = 0usize;
        for i in 1..FFT_SIZE {
            let mut bit = FFT_SIZE >> 1;
            while (j & bit) != 0 {
                j ^= bit;
                bit >>= 1;
            }
            j ^= bit;
            bitrev_full[i] = j as u16;
        }

        let mut twiddles_full = Vec::with_capacity(FFT_SIZE - 1);
        let mut len = 2usize;
        while len <= FFT_SIZE {
            let half = len / 2;
            let step = -2.0 * std::f64::consts::PI / (len as f64);
            for k in 0..half {
                let angle = step * (k as f64);
                twiddles_full.push(Complex {
                    re: angle.cos() as f32,
                    im: angle.sin() as f32,
                });
            }
            len <<= 1;
        }

        let mut bitrev_half = [0u16; HALF_FFT_SIZE];
        let mut jh = 0usize;
        for i in 1..HALF_FFT_SIZE {
            let mut bit = HALF_FFT_SIZE >> 1;
            while (jh & bit) != 0 {
                jh ^= bit;
                bit >>= 1;
            }
            jh ^= bit;
            bitrev_half[i] = jh as u16;
        }

        let mut twiddles_half = Vec::with_capacity(HALF_FFT_SIZE - 1);
        let mut len_h = 2usize;
        while len_h <= HALF_FFT_SIZE {
            let half = len_h / 2;
            let step = -2.0 * std::f64::consts::PI / (len_h as f64);
            for k in 0..half {
                let angle = step * (k as f64);
                twiddles_half.push(Complex {
                    re: angle.cos() as f32,
                    im: angle.sin() as f32,
                });
            }
            len_h <<= 1;
        }

        let mut r2c_twiddles = [Complex { re: 1.0, im: 0.0 }; HALF_FFT_SIZE / 2];
        let step_n = -2.0 * std::f64::consts::PI / (FFT_SIZE as f64);
        for (k, slot) in r2c_twiddles.iter_mut().enumerate() {
            let angle = step_n * (k as f64);
            *slot = Complex {
                re: angle.cos() as f32,
                im: angle.sin() as f32,
            };
        }

        FftTables {
            bitrev_full,
            twiddles_full,
            bitrev_half,
            twiddles_half,
            r2c_twiddles,
        }
    })
}

pub(crate) fn fft_in_place(buf: &mut [Complex; FFT_SIZE]) {
    let tables = fft_tables();
    for i in 1..FFT_SIZE {
        let j = tables.bitrev_full[i] as usize;
        if i < j {
            buf.swap(i, j);
        }
    }

    let mut tw_offset = 0usize;
    let mut len = 2usize;
    while len <= FFT_SIZE {
        let half = len / 2;
        let tw = &tables.twiddles_full[tw_offset..tw_offset + half];
        let mut i = 0usize;
        while i < FFT_SIZE {
            for k in 0..half {
                let w = tw[k];
                let u = buf[i + k];
                let v_raw = buf[i + k + half];
                let v = Complex {
                    re: v_raw.re * w.re - v_raw.im * w.im,
                    im: v_raw.re * w.im + v_raw.im * w.re,
                };
                buf[i + k] = Complex {
                    re: u.re + v.re,
                    im: u.im + v.im,
                };
                buf[i + k + half] = Complex {
                    re: u.re - v.re,
                    im: u.im - v.im,
                };
            }
            i += len;
        }
        tw_offset += half;
        len <<= 1;
    }
}

/// Real-to-complex 1024-point FFT returning bins `0..512` (`DC..Nyquist-1`),
/// computed via a packed 512-point complex FFT with precomputed twiddles (~2.5x fewer ops
/// than a 1024-point complex FFT with mathematically identical magnitudes).
pub(crate) fn fft_real_1024(real_in: &[f32; FFT_SIZE], out: &mut [Complex; HALF_FFT_SIZE]) {
    let tables = fft_tables();

    // Pack even/odd real samples into 512 complex points in bit-reversed order directly.
    for k in 0..HALF_FFT_SIZE {
        let dst = tables.bitrev_half[k] as usize;
        out[dst] = Complex {
            re: real_in[2 * k],
            im: real_in[2 * k + 1],
        };
    }

    // 512-point radix-2 FFT using precomputed twiddles.
    let mut tw_offset = 0usize;
    let mut len = 2usize;
    while len <= HALF_FFT_SIZE {
        let half = len / 2;
        let tw = &tables.twiddles_half[tw_offset..tw_offset + half];
        let mut i = 0usize;
        while i < HALF_FFT_SIZE {
            for k in 0..half {
                let w = tw[k];
                let u = out[i + k];
                let v_raw = out[i + k + half];
                let v = Complex {
                    re: v_raw.re * w.re - v_raw.im * w.im,
                    im: v_raw.re * w.im + v_raw.im * w.re,
                };
                out[i + k] = Complex {
                    re: u.re + v.re,
                    im: u.im + v.im,
                };
                out[i + k + half] = Complex {
                    re: u.re - v.re,
                    im: u.im - v.im,
                };
            }
            i += len;
        }
        tw_offset += half;
        len <<= 1;
    }

    // Unpack Z[0..512] -> X[0..512]
    let z0 = out[0];
    out[0] = Complex {
        re: z0.re + z0.im,
        im: 0.0,
    };

    let quarter = HALF_FFT_SIZE / 2; // 256
    for k in 1..quarter {
        let a = out[k];
        let b_raw = out[HALF_FFT_SIZE - k];
        let even_re = 0.5 * (a.re + b_raw.re);
        let even_im = 0.5 * (a.im - b_raw.im);
        let odd_re = 0.5 * (a.im + b_raw.im);
        let odd_im = -0.5 * (a.re - b_raw.re);

        let w = tables.r2c_twiddles[k];
        let tw_re = odd_re * w.re - odd_im * w.im;
        let tw_im = odd_re * w.im + odd_im * w.re;

        out[k] = Complex {
            re: even_re + tw_re,
            im: even_im + tw_im,
        };
        out[HALF_FFT_SIZE - k] = Complex {
            re: even_re - tw_re,
            im: -(even_im - tw_im),
        };
    }

    let zq = out[quarter];
    out[quarter] = Complex {
        re: zq.re,
        im: -zq.im,
    };
}

pub(crate) fn build_hann_window() -> [f32; FFT_SIZE] {
    let mut win = [0.0f32; FFT_SIZE];
    for (n, slot) in win.iter_mut().enumerate() {
        *slot = 0.5 * (1.0 - (2.0 * PI * (n as f32) / (FFT_SIZE as f32)).cos());
    }
    win
}

struct StreamingBandAnalyzer {
    band_sample_rate: f64,
    hop_samples: usize,
    bin_lo: usize,
    bin_hi: usize,
    window: [f32; FFT_SIZE],
    ring: [f32; FFT_SIZE],
    write_pos: usize,
    filled: usize,
    total_samples: u64,
    hop_countdown: usize,
    prev_mag: [f32; HALF_FFT_SIZE],
    real_buf: [f32; FFT_SIZE],
    fft_buf: [Complex; HALF_FFT_SIZE],
    pub flux: Vec<f32>,
    pub frame_times_sec: Vec<f64>,
}

impl StreamingBandAnalyzer {
    fn new(band_sample_rate: f64, hop_samples: usize, freq_lo_hz: f64, freq_hi_hz: f64) -> Self {
        let bin_hz = band_sample_rate / (FFT_SIZE as f64);
        let bin_lo = ((freq_lo_hz / bin_hz).floor() as usize).max(1);
        let bin_hi = ((freq_hi_hz / bin_hz).ceil() as usize).min(FFT_SIZE / 2 - 1);
        Self {
            band_sample_rate,
            hop_samples,
            bin_lo,
            bin_hi,
            window: build_hann_window(),
            ring: [0.0f32; FFT_SIZE],
            write_pos: 0,
            filled: 0,
            total_samples: 0,
            hop_countdown: FFT_SIZE,
            prev_mag: [0.0f32; HALF_FFT_SIZE],
            real_buf: [0.0f32; FFT_SIZE],
            fft_buf: [Complex { re: 0.0, im: 0.0 }; HALF_FFT_SIZE],
            flux: Vec::new(),
            frame_times_sec: Vec::new(),
        }
    }

    fn push_sample(&mut self, sample: f32) {
        self.ring[self.write_pos] = sample;
        self.write_pos = (self.write_pos + 1) & (FFT_SIZE - 1);
        if self.filled < FFT_SIZE {
            self.filled += 1;
        }
        self.total_samples += 1;
        self.hop_countdown = self.hop_countdown.saturating_sub(1);

        if self.filled == FFT_SIZE && self.hop_countdown == 0 {
            self.compute_frame();
            self.hop_countdown = self.hop_samples;
        }
    }

    fn compute_frame(&mut self) {
        let start = self.write_pos;
        let first_len = FFT_SIZE - start;
        for i in 0..first_len {
            self.real_buf[i] = self.ring[start + i] * self.window[i];
        }
        for i in 0..start {
            self.real_buf[first_len + i] = self.ring[i] * self.window[first_len + i];
        }
        fft_real_1024(&self.real_buf, &mut self.fft_buf);

        let mut pos_flux = 0.0f32;
        for bin in self.bin_lo..=self.bin_hi {
            let c = self.fft_buf[bin];
            let mag = (c.re * c.re + c.im * c.im).sqrt();
            let diff = mag - self.prev_mag[bin];
            if diff > 0.0 {
                pos_flux += diff;
            }
            self.prev_mag[bin] = mag;
        }

        let center_sample = self.total_samples.saturating_sub((FFT_SIZE / 2) as u64);
        let time_sec = (center_sample as f64) / self.band_sample_rate;
        self.flux.push(pos_flux);
        self.frame_times_sec.push(time_sec);
    }
}

pub(crate) fn pick_transients(
    flux: &[f32],
    times: &[f64],
    band: TransientBand,
    sensitivity: f32,
) -> Vec<TransientMarker> {
    if flux.len() < 3 {
        return Vec::new();
    }
    let sens = sensitivity.clamp(0.0, 1.0);
    let max_flux = flux.iter().copied().fold(0.0f32, f32::max);
    if max_flux <= 1e-6 {
        return Vec::new();
    }

    let mult = 1.4 + (1.0 - sens) * 2.4;
    let abs_floor = max_flux * (0.14 - 0.09 * sens).max(0.02);
    let radius = 16usize;
    let mut scratch = Vec::with_capacity(radius * 2 + 1);
    let mut candidates = Vec::new();

    for i in 1..(flux.len() - 1) {
        let cur = flux[i];
        if cur < flux[i - 1] || cur <= flux[i + 1] {
            continue;
        }
        let lo = i.saturating_sub(radius);
        let hi = (i + radius + 1).min(flux.len());
        scratch.clear();
        scratch.extend_from_slice(&flux[lo..hi]);
        let mid = scratch.len() / 2;
        let (_, median_ref, _) = scratch.select_nth_unstable_by(mid, |a, b| a.total_cmp(b));
        let median = *median_ref;
        let thresh = median * mult + abs_floor;
        if cur > thresh {
            candidates.push((i, cur));
        }
    }

    // Greedy non-maximum suppression within 85 ms to avoid double-triggering on a single burst
    let min_gap_sec = 0.085;
    let mut selected: Vec<TransientMarker> = Vec::new();
    for (idx, val) in candidates {
        let t = times[idx];
        let strength = (val / max_flux).clamp(0.0, 1.0);
        if let Some(last) = selected.last_mut() {
            if t - last.time_sec < min_gap_sec {
                if strength > last.strength {
                    last.time_sec = t;
                    last.strength = strength;
                }
                continue;
            }
        }
        selected.push(TransientMarker {
            time_sec: t,
            band,
            strength,
        });
    }

    selected
}

fn build_time_aligned_excess(flux: &[f32], times: &[f64], hop_sec: f64, out: &mut [f64]) {
    let max_flux = flux.iter().copied().fold(0.0f32, f32::max);
    if max_flux <= 1e-6 || out.is_empty() {
        return;
    }
    let radius = 12usize;
    let mut scratch = Vec::with_capacity(radius * 2 + 1);
    for (i, &val) in flux.iter().enumerate() {
        let lo = i.saturating_sub(radius);
        let hi = (i + radius + 1).min(flux.len());
        scratch.clear();
        scratch.extend_from_slice(&flux[lo..hi]);
        let mid = scratch.len() / 2;
        let (_, median_ref, _) = scratch.select_nth_unstable_by(mid, |a, b| a.total_cmp(b));
        let median = *median_ref;
        let excess = ((val - median * 1.2) / max_flux).max(0.0) as f64;
        if excess > 0.0 {
            let bin = (times[i] / hop_sec).round() as isize;
            if bin >= 0 && (bin as usize) < out.len() {
                out[bin as usize] += excess;
            }
        }
    }
}

pub(crate) fn estimate_bpm_autocorrelation(
    low_flux: &[f32],
    low_times: &[f64],
    high_flux: &[f32],
    high_times: &[f64],
    duration_sec: f64,
    hop_sec: f64,
) -> f32 {
    if hop_sec <= 0.0 || duration_sec <= 0.5 {
        return 120.0;
    }
    let n = ((duration_sec / hop_sec).ceil() as usize).max(1);
    if n < 32 {
        return 120.0;
    }

    let mut combined_raw = vec![0.0f64; n];
    let mut low_raw = vec![0.0f64; n];
    build_time_aligned_excess(low_flux, low_times, hop_sec, &mut low_raw);
    build_time_aligned_excess(low_flux, low_times, hop_sec, &mut combined_raw);
    build_time_aligned_excess(high_flux, high_times, hop_sec, &mut combined_raw);

    // Time-invariant zero-phase Gaussian smoothing (~15ms sigma, ~35ms FWHM) absorbs the
    // leading-edge group-delay difference between the 4:1 decimated low FFT (93ms window) and
    // full-rate high FFT (23ms window) as well as natural groove jitter without smearing 230 BPM beats.
    let sigma_bins = (0.015 / hop_sec).clamp(1.0, 6.0);
    let radius = (sigma_bins * 2.5).ceil() as usize;
    let mut kernel = Vec::with_capacity(radius * 2 + 1);
    let mut k_sum = 0.0f64;
    for d in -(radius as isize)..=(radius as isize) {
        let w = (-0.5 * ((d as f64) / sigma_bins).powi(2)).exp();
        kernel.push(w);
        k_sum += w;
    }
    for w in &mut kernel {
        *w /= k_sum;
    }
    let smooth_gauss = |src: &[f64]| -> Vec<f64> {
        let len = src.len();
        let mut dst = vec![0.0f64; len];
        for i in 0..len {
            let mut acc = 0.0f64;
            for (k_idx, &w) in kernel.iter().enumerate() {
                let offset = k_idx as isize - radius as isize;
                let j = (i as isize + offset).clamp(0, (len - 1) as isize) as usize;
                acc += src[j] * w;
            }
            dst[i] = acc;
        }
        dst
    };
    let combined = smooth_gauss(&combined_raw);
    let low_only = smooth_gauss(&low_raw);

    let min_lag = ((60.0 / 235.0) / hop_sec).floor().max(1.0) as usize;
    let max_lag = ((1.0 / hop_sec).ceil() as usize).min(n.saturating_sub(4));
    if max_lag <= min_lag + 2 {
        return 120.0;
    }

    let eval_norm_corr = |sig: &[f64], lag: usize| -> f64 {
        if lag == 0 || lag >= n {
            return 0.0;
        }
        let mut sum = 0.0f64;
        let overlap = n - lag;
        for i in 0..overlap {
            sum += sig[i] * sig[i + lag];
        }
        sum / (overlap as f64)
    };

    let mut raw_corr = vec![0.0f64; max_lag + 2];
    let mut low_corr_cache = vec![f64::NAN; max_lag + 2];
    let mut eval_low_corr = |lag: usize| -> f64 {
        if lag == 0 || lag >= n {
            return 0.0;
        }
        let cached = low_corr_cache[lag];
        if !cached.is_nan() {
            return cached;
        }
        let v = eval_norm_corr(&low_only, lag);
        low_corr_cache[lag] = v;
        v
    };
    let mut corr_by_lag = vec![0.0f64; max_lag + 2];
    for lag in (min_lag.saturating_sub(1))..=(max_lag + 1).min(n - 1) {
        raw_corr[lag] = eval_norm_corr(&combined, lag);
    }
    for lag in (min_lag.saturating_sub(1))..=(max_lag + 1).min(n - 1) {
        if lag == 0 || lag >= n {
            continue;
        }
        let norm_corr = raw_corr[lag];
        let bpm = 60.0 / ((lag as f64) * hop_sec);
        let octave_ratio = (bpm / 125.0).log2();
        let sigma = if octave_ratio < 0.0 { 0.65 } else { 0.90 };
        let mut prior = (-0.5 * (octave_ratio / sigma).powi(2)).exp();
        if bpm < 92.0 && norm_corr > 1e-9 {
            let half_lag = lag / 2;
            if half_lag >= min_lag && half_lag <= max_lag {
                let lo_h = half_lag.saturating_sub(1).max(min_lag);
                let hi_h = (half_lag + 1).min(max_lag);
                let half_corr = raw_corr[lo_h..=hi_h].iter().copied().fold(0.0f64, f64::max);
                let double_ratio = half_corr / norm_corr;
                let low_corr = eval_low_corr(lag);
                let low_double_ratio = if low_corr > 1e-9 {
                    let mut low_half = 0.0f64;
                    for h in lo_h..=hi_h {
                        low_half = low_half.max(eval_low_corr(h));
                    }
                    low_half / low_corr
                } else {
                    0.0
                };
                if low_double_ratio >= 0.55 && double_ratio >= 0.32 {
                    prior *= 0.42;
                } else if double_ratio > 0.35 {
                    let t = ((double_ratio - 0.35) / 0.15).clamp(0.0, 1.0);
                    prior *= (1.0 - 0.56 * t).max(0.44);
                }
            }
            let third_lag = lag / 3;
            if third_lag >= min_lag && third_lag <= max_lag {
                let lo_t = third_lag.saturating_sub(1).max(min_lag);
                let hi_t = (third_lag + 1).min(max_lag);
                let third_corr = raw_corr[lo_t..=hi_t].iter().copied().fold(0.0f64, f64::max);
                if (third_corr / norm_corr) >= 0.45 {
                    prior *= 0.42;
                }
            }
        } else if bpm < 115.0 && norm_corr > 1e-9 {
            let half_lag = lag / 2;
            if half_lag >= min_lag && half_lag <= max_lag {
                let lo_h = half_lag.saturating_sub(1).max(min_lag);
                let hi_h = (half_lag + 1).min(max_lag);
                let half_corr = raw_corr[lo_h..=hi_h].iter().copied().fold(0.0f64, f64::max);
                let double_ratio = half_corr / norm_corr;
                let low_corr = eval_low_corr(lag);
                let low_double_ratio = if low_corr > 1e-9 {
                    let mut low_half = 0.0f64;
                    for h in lo_h..=hi_h {
                        low_half = low_half.max(eval_low_corr(h));
                    }
                    low_half / low_corr
                } else {
                    0.0
                };
                if low_double_ratio >= 0.65 && double_ratio >= 0.50 {
                    prior *= 0.58;
                } else if double_ratio > 0.58 {
                    let t = ((double_ratio - 0.58) / 0.12).clamp(0.0, 1.0);
                    prior *= (1.0 - 0.42 * t).max(0.58);
                }
            }
        }
        corr_by_lag[lag] = norm_corr * prior;
    }

    let mut best_lag = min_lag;
    let mut best_score = f64::NEG_INFINITY;
    for lag in min_lag..=max_lag {
        if corr_by_lag[lag] > best_score {
            best_score = corr_by_lag[lag];
            best_lag = lag;
        }
    }

    if best_score <= 1e-9 {
        return 120.0;
    }

    // Parabolic interpolation around best_lag using unbiased raw_corr (when locally peaking)
    // so the tempo prior slope does not pull fast-tempo estimates slightly downward.
    let refined_lag = if best_lag > min_lag && best_lag < max_lag {
        let (y0, y1, y2) = if raw_corr[best_lag] >= raw_corr[best_lag - 1]
            && raw_corr[best_lag] >= raw_corr[best_lag + 1]
        {
            (
                raw_corr[best_lag - 1],
                raw_corr[best_lag],
                raw_corr[best_lag + 1],
            )
        } else {
            (
                corr_by_lag[best_lag - 1],
                corr_by_lag[best_lag],
                corr_by_lag[best_lag + 1],
            )
        };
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

    let bpm = 60.0 / (refined_lag * hop_sec);
    (bpm as f32).clamp(60.0, 230.0)
}

#[derive(Clone, Copy, Default)]
struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl Biquad {
    fn lowpass(fc: f32, sr: f32) -> Self {
        let w0 = 2.0 * PI * (fc / sr).clamp(0.0005, 0.45);
        let cos_w = w0.cos();
        let alpha = w0.sin() / std::f32::consts::SQRT_2;
        let a0 = 1.0 + alpha;
        Self {
            b0: ((1.0 - cos_w) * 0.5) / a0,
            b1: (1.0 - cos_w) / a0,
            b2: ((1.0 - cos_w) * 0.5) / a0,
            a1: (-2.0 * cos_w) / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    fn highpass(fc: f32, sr: f32) -> Self {
        let w0 = 2.0 * PI * (fc / sr).clamp(0.0005, 0.45);
        let cos_w = w0.cos();
        let alpha = w0.sin() / std::f32::consts::SQRT_2;
        let a0 = 1.0 + alpha;
        Self {
            b0: ((1.0 + cos_w) * 0.5) / a0,
            b1: -(1.0 + cos_w) / a0,
            b2: ((1.0 + cos_w) * 0.5) / a0,
            a1: (-2.0 * cos_w) / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

/// Analyze an audio stream chunk-by-chunk (`<= STREAM_CHUNK_FRAMES` per chunk) so
/// peak working memory stays bounded (`< 2 MB`) even on long recordings.
pub fn analyze_streaming_chunks<I>(
    sample_rate: u32,
    channels: usize,
    sha256: String,
    transient_sensitivity: f32,
    chunks: I,
) -> AudioAnalysisResult
where
    I: IntoIterator<Item = Vec<f32>>,
{
    let sr = sample_rate.max(8000);
    let ch = channels.max(1);
    let low_sr = (sr as f64) / (LOW_DECIMATION_FACTOR as f64);

    let mut low_band = StreamingBandAnalyzer::new(low_sr, LOW_HOP_SAMPLES, 40.0, 140.0);
    let mut high_band = StreamingBandAnalyzer::new(sr as f64, HIGH_HOP_SAMPLES, 1500.0, 8000.0);

    // 7-tap Hamming-windowed sinc approximation anti-alias kernel for 4:1 decimation
    const AA_TAPS: [f32; 7] = [0.04, 0.11, 0.21, 0.28, 0.21, 0.11, 0.04];
    let mut aa_hist = [0.0f32; 7];
    let mut aa_phase = 0usize;

    let samples_per_peak = ((sr as usize) / 100).max(1);
    let mut cur_min = f32::INFINITY;
    let mut cur_max = f32::NEG_INFINITY;
    let mut cur_peak_count = 0usize;
    let mut waveform_peaks = Vec::new();

    // 2nd-order Butterworth 3-band crossover (<250 Hz low, 250 Hz..2.5 kHz mid, >2.5 kHz high)
    let sr_f = sr as f32;
    let mut low_lp = Biquad::lowpass(250.0, sr_f);
    let mut mid_hp = Biquad::highpass(250.0, sr_f);
    let mut mid_lp = Biquad::lowpass(2500.0, sr_f);
    let mut high_hp = Biquad::highpass(2500.0, sr_f);
    let mut cur_low_sq = 0.0f32;
    let mut cur_mid_sq = 0.0f32;
    let mut cur_high_sq = 0.0f32;
    let mut raw_band_peaks: Vec<WaveformBandPeak> = Vec::new();

    let mut mono_buf = Vec::with_capacity(STREAM_CHUNK_FRAMES);
    let mut total_frames: u64 = 0;

    for chunk in chunks {
        let frames_in_chunk = chunk.len() / ch;
        for frame_start in (0..frames_in_chunk).step_by(STREAM_CHUNK_FRAMES) {
            let frame_end = (frame_start + STREAM_CHUNK_FRAMES).min(frames_in_chunk);
            mono_buf.clear();
            for f in frame_start..frame_end {
                let base = f * ch;
                let mut sum = 0.0f32;
                for c in 0..ch {
                    sum += chunk[base + c];
                }
                mono_buf.push(sum / (ch as f32));
            }

            for &s in &mono_buf {
                total_frames += 1;

                // 3-band Butterworth crossover
                let low_s = low_lp.process(s);
                let mid_s = mid_lp.process(mid_hp.process(s));
                let high_s = high_hp.process(s);
                cur_low_sq += low_s * low_s;
                cur_mid_sq += mid_s * mid_s;
                cur_high_sq += high_s * high_s;

                // Update waveform peak bucket
                cur_min = cur_min.min(s);
                cur_max = cur_max.max(s);
                cur_peak_count += 1;
                if cur_peak_count >= samples_per_peak {
                    let inv_n = 1.0 / (cur_peak_count as f32);
                    waveform_peaks.push(WaveformPeak {
                        min: cur_min,
                        max: cur_max,
                    });
                    raw_band_peaks.push(WaveformBandPeak {
                        low: (cur_low_sq * inv_n).sqrt(),
                        mid: (cur_mid_sq * inv_n).sqrt() * 1.1,
                        high: (cur_high_sq * inv_n).sqrt() * 1.25,
                    });
                    cur_min = f32::INFINITY;
                    cur_max = f32::NEG_INFINITY;
                    cur_low_sq = 0.0;
                    cur_mid_sq = 0.0;
                    cur_high_sq = 0.0;
                    cur_peak_count = 0;
                }

                // Feed high-rate band (1.5 kHz to 8 kHz)
                high_band.push_sample(s);

                // Anti-aliased 4:1 decimator feeding low-rate band (40 Hz to 140 Hz)
                aa_hist.copy_within(1.., 0);
                aa_hist[6] = s;
                aa_phase += 1;
                if aa_phase >= LOW_DECIMATION_FACTOR {
                    aa_phase = 0;
                    let mut decimated = 0.0f32;
                    for (t, h) in AA_TAPS.iter().zip(aa_hist.iter()) {
                        decimated += t * h;
                    }
                    low_band.push_sample(decimated);
                }
            }
        }
    }

    if cur_peak_count > 0 {
        let inv_n = 1.0 / (cur_peak_count as f32);
        waveform_peaks.push(WaveformPeak {
            min: cur_min,
            max: cur_max,
        });
        raw_band_peaks.push(WaveformBandPeak {
            low: (cur_low_sq * inv_n).sqrt(),
            mid: (cur_mid_sq * inv_n).sqrt() * 1.1,
            high: (cur_high_sq * inv_n).sqrt() * 1.25,
        });
    }

    let max_band_val = raw_band_peaks
        .iter()
        .fold(0.0f32, |acc, bp| acc.max(bp.low).max(bp.mid).max(bp.high))
        .max(1e-4);
    let waveform_band_peaks: Vec<WaveformBandPeak> = raw_band_peaks
        .into_iter()
        .map(|bp| WaveformBandPeak {
            low: (bp.low / max_band_val).clamp(0.0, 1.0),
            mid: (bp.mid / max_band_val).clamp(0.0, 1.0),
            high: (bp.high / max_band_val).clamp(0.0, 1.0),
        })
        .collect();

    let mut kicks = pick_transients(
        &low_band.flux,
        &low_band.frame_times_sec,
        TransientBand::Kick,
        transient_sensitivity,
    );
    let mut snares = pick_transients(
        &high_band.flux,
        &high_band.frame_times_sec,
        TransientBand::Snare,
        transient_sensitivity,
    );

    let grid_offset_sec = kicks.first().map(|k| k.time_sec).unwrap_or(0.0);

    let duration_sec = (total_frames as f64) / (sr as f64);
    let hop_sec = (HIGH_HOP_SAMPLES as f64) / (sr as f64);
    let estimated_bpm = estimate_bpm_autocorrelation(
        &low_band.flux,
        &low_band.frame_times_sec,
        &high_band.flux,
        &high_band.frame_times_sec,
        duration_sec,
        hop_sec,
    );

    let mut transients = Vec::with_capacity(kicks.len() + snares.len());
    transients.append(&mut kicks);
    transients.append(&mut snares);
    transients.sort_by(|a, b| a.time_sec.total_cmp(&b.time_sec));

    AudioAnalysisResult {
        sha256,
        sample_rate: sr,
        duration_sec,
        estimated_bpm,
        grid_offset_sec,
        transients,
        waveform_peaks,
        waveform_band_peaks,
    }
}

/// Parse uncompressed PCM WAV bytes (16-bit int or 32-bit float) via streaming `4096`-frame chunks.
pub fn analyze_wav_bytes_streaming(
    wav_bytes: &[u8],
    transient_sensitivity: f32,
) -> Result<AudioAnalysisResult, String> {
    if wav_bytes.len() < 44 || &wav_bytes[0..4] != b"RIFF" || &wav_bytes[8..12] != b"WAVE" {
        return Err("invalid WAV header".into());
    }

    let mut pos = 12usize;
    let mut audio_format: u16 = 0;
    let mut channels: u16 = 0;
    let mut sample_rate: u32 = 0;
    let mut bits_per_sample: u16 = 0;
    let mut data_slice: Option<&[u8]> = None;

    while pos + 8 <= wav_bytes.len() {
        let id = &wav_bytes[pos..pos + 4];
        let size = u32::from_le_bytes(wav_bytes[pos + 4..pos + 8].try_into().unwrap()) as usize;
        let payload_start = pos + 8;
        let payload_end = (payload_start + size).min(wav_bytes.len());
        if id == b"fmt " && payload_end >= payload_start + 16 {
            let p = &wav_bytes[payload_start..payload_end];
            audio_format = u16::from_le_bytes([p[0], p[1]]);
            channels = u16::from_le_bytes([p[2], p[3]]);
            sample_rate = u32::from_le_bytes([p[4], p[5], p[6], p[7]]);
            bits_per_sample = u16::from_le_bytes([p[14], p[15]]);
        } else if id == b"data" {
            data_slice = Some(&wav_bytes[payload_start..payload_end]);
        }
        pos = payload_start + size + (size & 1);
    }

    let data = data_slice.ok_or_else(|| "missing WAV data chunk".to_string())?;
    if channels == 0 || sample_rate == 0 {
        return Err("invalid WAV format parameters".into());
    }
    let bytes_per_sample = match (audio_format, bits_per_sample) {
        (1, 16) => 2usize,
        (1, 24) => 3usize,
        (3, 32) => 4usize,
        _ => {
            return Err(format!(
                "unsupported WAV format {audio_format}/{bits_per_sample}-bit"
            ))
        }
    };

    let sha256 = compute_sha256_hex(wav_bytes);
    let ch = channels as usize;
    let frame_bytes = ch * bytes_per_sample;
    let total_frames = data.len() / frame_bytes;

    let chunks = (0..total_frames)
        .step_by(STREAM_CHUNK_FRAMES)
        .map(|f_start| {
            let f_end = (f_start + STREAM_CHUNK_FRAMES).min(total_frames);
            let mut out = Vec::with_capacity((f_end - f_start) * ch);
            for f in f_start..f_end {
                let base = f * frame_bytes;
                for c in 0..ch {
                    let s_off = base + c * bytes_per_sample;
                    let sample = if audio_format == 1 && bits_per_sample == 16 {
                        let raw = i16::from_le_bytes([data[s_off], data[s_off + 1]]);
                        (raw as f32) / 32768.0
                    } else if audio_format == 1 && bits_per_sample == 24 {
                        let b0 = data[s_off] as i32;
                        let b1 = (data[s_off + 1] as i32) << 8;
                        let b2 = (data[s_off + 2] as i8 as i32) << 16;
                        ((b0 | b1 | b2) as f32) / 8_388_608.0
                    } else {
                        f32::from_le_bytes([
                            data[s_off],
                            data[s_off + 1],
                            data[s_off + 2],
                            data[s_off + 3],
                        ])
                    };
                    out.push(sample);
                }
            }
            out
        });

    Ok(analyze_streaming_chunks(
        sample_rate,
        ch,
        sha256,
        transient_sensitivity,
        chunks,
    ))
}

/// Decode any supported container/codec (MP3, FLAC, OGG/Vorbis, WAV/PCM, AAC/M4A)
/// through `symphonia` and analyze it in streaming chunks (interleaved f32).
pub fn analyze_audio_bytes_symphonia(
    bytes: &[u8],
    transient_sensitivity: f32,
) -> Result<AudioAnalysisResult, String> {
    use symphonia::core::audio::SampleBuffer;
    use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
    use symphonia::core::errors::Error as SymError;
    use symphonia::core::formats::FormatOptions;
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;
    use symphonia::core::probe::Hint;

    let sha256 = compute_sha256_hex(bytes);
    let cursor = std::io::Cursor::new(bytes.to_vec());
    let mss = MediaSourceStream::new(Box::new(cursor), Default::default());
    let probed = symphonia::default::get_probe()
        .format(
            &Hint::new(),
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("unsupported or corrupt audio file: {e}"))?;
    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "no decodable audio track".to_string())?;
    let track_id = track.id;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("unsupported audio codec: {e}"))?;
    let mut sample_rate = track.codec_params.sample_rate.unwrap_or(0);
    let mut channels = track.codec_params.channels.map(|c| c.count()).unwrap_or(0);

    // Decode the first packet eagerly to learn the real rate/channel layout, then
    // stream the remainder lazily to keep memory bounded.
    let mut pending: Option<Vec<f32>> = None;
    let mut sbuf: Option<SampleBuffer<f32>> = None;
    let mut next_chunk = |format: &mut Box<dyn symphonia::core::formats::FormatReader>,
                          sample_rate: &mut u32,
                          channels: &mut usize|
     -> Option<Vec<f32>> {
        loop {
            let packet = match format.next_packet() {
                Ok(p) => p,
                Err(_) => return None,
            };
            if packet.track_id() != track_id {
                continue;
            }
            match decoder.decode(&packet) {
                Ok(decoded) => {
                    let spec = *decoded.spec();
                    *sample_rate = spec.rate;
                    *channels = spec.channels.count();
                    let buf = sbuf.get_or_insert_with(|| {
                        SampleBuffer::<f32>::new(decoded.capacity() as u64, spec)
                    });
                    if (buf.capacity() as u64) < (decoded.capacity() * spec.channels.count()) as u64
                    {
                        *buf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
                    }
                    buf.copy_interleaved_ref(decoded);
                    return Some(buf.samples().to_vec());
                }
                Err(SymError::DecodeError(_)) => continue,
                Err(_) => return None,
            }
        }
    };

    if let Some(first) = next_chunk(&mut format, &mut sample_rate, &mut channels) {
        pending = Some(first);
    }
    if pending.is_none() || sample_rate == 0 || channels == 0 {
        return Err("audio file contains no decodable samples".into());
    }

    let sr = sample_rate;
    let ch = channels;
    let chunks = std::iter::from_fn(move || {
        if let Some(p) = pending.take() {
            return Some(p);
        }
        let mut s = sr;
        let mut c = ch;
        next_chunk(&mut format, &mut s, &mut c).filter(|_| c == ch)
    });
    Ok(analyze_streaming_chunks(
        sr,
        ch,
        sha256,
        transient_sensitivity,
        chunks,
    ))
}

/// Decode any symphonia-supported audio container/codec (MP3, FLAC, OGG/Vorbis, WAV/PCM, AAC/M4A)
/// into a mono `f32` PCM buffer and its sample rate (Hz) for Track Energy / Auto Timeline analysis.
pub fn decode_mono_pcm_symphonia(bytes: &[u8]) -> Result<(Vec<f32>, u32), String> {
    use symphonia::core::audio::SampleBuffer;
    use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
    use symphonia::core::errors::Error as SymError;
    use symphonia::core::formats::FormatOptions;
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;
    use symphonia::core::probe::Hint;

    let cursor = std::io::Cursor::new(bytes.to_vec());
    let mss = MediaSourceStream::new(Box::new(cursor), Default::default());
    let probed = symphonia::default::get_probe()
        .format(
            &Hint::new(),
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("unsupported or corrupt audio file: {e}"))?;
    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "no decodable audio track".to_string())?;
    let track_id = track.id;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("unsupported audio codec: {e}"))?;
    let mut sample_rate = track.codec_params.sample_rate.unwrap_or(0);
    let mut mono = Vec::<f32>::new();
    let mut sbuf: Option<SampleBuffer<f32>> = None;

    while let Ok(packet) = format.next_packet() {
        if packet.track_id() != track_id {
            continue;
        }
        match decoder.decode(&packet) {
            Ok(decoded) => {
                let spec = *decoded.spec();
                sample_rate = spec.rate;
                let ch = spec.channels.count().max(1);
                let buf = sbuf.get_or_insert_with(|| {
                    SampleBuffer::<f32>::new(decoded.capacity() as u64, spec)
                });
                if (buf.capacity() as u64) < (decoded.capacity() * ch) as u64 {
                    *buf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
                }
                buf.copy_interleaved_ref(decoded);
                let interleaved = buf.samples();
                if ch == 1 {
                    mono.extend_from_slice(interleaved);
                } else {
                    let inv = 1.0 / (ch as f32);
                    for frame in interleaved.chunks_exact(ch) {
                        let sum: f32 = frame.iter().copied().sum();
                        mono.push(sum * inv);
                    }
                }
            }
            Err(SymError::DecodeError(_)) => continue,
            Err(_) => break,
        }
    }

    if mono.is_empty() || sample_rate == 0 {
        return Err("audio file contains no decodable samples".into());
    }
    Ok((mono, sample_rate))
}

/// Generate a synthetic drum track (80 Hz kick on beats 1 & 3, 3 kHz snare on beats 2 & 4)
/// in `4096`-frame mono chunks for deterministic unit testing and studio preview.
pub fn generate_synthetic_drum_track_chunks(
    sample_rate: u32,
    bpm: f32,
    duration_sec: f64,
    grid_offset_sec: f64,
) -> Vec<Vec<f32>> {
    let total_frames = (duration_sec * (sample_rate as f64)).round() as usize;
    let beat_period = 60.0 / (bpm.max(20.0) as f64);

    let mut beat_events: Vec<(f64, bool)> = Vec::new();
    let mut t = grid_offset_sec;
    let mut beat_idx = 0usize;
    while t < duration_sec - 0.05 {
        let is_kick = beat_idx % 2 == 0;
        beat_events.push((t, is_kick));
        beat_idx += 1;
        t += beat_period;
    }

    let mut chunks = Vec::new();
    for start in (0..total_frames).step_by(STREAM_CHUNK_FRAMES) {
        let end = (start + STREAM_CHUNK_FRAMES).min(total_frames);
        let mut chunk = vec![0.0f32; end - start];
        for (i, slot) in chunk.iter_mut().enumerate() {
            let sample_idx = start + i;
            let cur_t = (sample_idx as f64) / (sample_rate as f64);
            let mut val = 0.0f64;
            for &(evt_t, is_kick) in &beat_events {
                let dt = cur_t - evt_t;
                if (0.0..0.090).contains(&dt) {
                    if is_kick {
                        let env = (-dt / 0.032).exp();
                        val += env * (2.0 * std::f64::consts::PI * 80.0 * dt).sin();
                    } else {
                        let env = (-dt / 0.025).exp();
                        val += env * (2.0 * std::f64::consts::PI * 3000.0 * dt).sin();
                    }
                }
            }
            *slot = val.clamp(-1.0, 1.0) as f32;
        }
        chunks.push(chunk);
    }

    chunks
}

/// Generate a synthetic multi-section track in `STREAM_CHUNK_FRAMES` mono chunks.
/// Each section is `(duration_sec, level 0..1, drums_enabled)`.
/// Quiet sections use a 220 Hz pad without drums; loud sections add kicks (80 Hz),
/// snares (3 kHz), and deterministic pseudo-noise hi-hats.
pub fn generate_synthetic_sectioned_track_chunks(
    sample_rate: u32,
    bpm: f32,
    sections: &[(f64, f32, bool)],
) -> Vec<Vec<f32>> {
    let sr = sample_rate.max(8000) as f64;
    let total_dur: f64 = sections.iter().map(|s| s.0.max(0.0)).sum();
    let total_frames = (total_dur * sr).round() as usize;
    let beat_period = 60.0 / (bpm.max(20.0) as f64);

    // Precompute section boundaries: (start_sec, end_sec, level, drums)
    let mut bounds: Vec<(f64, f64, f32, bool)> = Vec::with_capacity(sections.len());
    let mut acc = 0.0;
    for &(dur, level, drums) in sections {
        let d = dur.max(0.0);
        bounds.push((acc, acc + d, level.clamp(0.0, 1.0), drums));
        acc += d;
    }

    let mut chunks = Vec::new();
    let mut noise_state: u64 = 0x9E37_79B9_7F4A_7C15;
    for start in (0..total_frames).step_by(STREAM_CHUNK_FRAMES) {
        let end = (start + STREAM_CHUNK_FRAMES).min(total_frames);
        let mut chunk = vec![0.0f32; end - start];
        for (i, slot) in chunk.iter_mut().enumerate() {
            let sample_idx = start + i;
            let cur_t = (sample_idx as f64) / sr;
            let Some(&(_, _, level, drums)) = bounds
                .iter()
                .find(|&&(s, e, _, _)| cur_t >= s && cur_t < e)
                .or_else(|| bounds.last())
            else {
                continue;
            };
            if level <= 1e-6 {
                *slot = 0.0;
                continue;
            }
            let lvl = level as f64;
            let mut val = 0.25 * lvl * (2.0 * std::f64::consts::PI * 220.0 * cur_t).sin();
            if drums {
                let beat_pos = cur_t / beat_period;
                let beat_idx = beat_pos.floor() as usize;
                let dt_beat = (beat_pos - beat_pos.floor()) * beat_period;
                let bar_slot = beat_idx % 4;
                // Kick on 1 & 3 (stronger on beat 1 for downbeat clarity)
                if bar_slot == 0 || bar_slot == 2 {
                    if dt_beat < 0.090 {
                        let env = (-dt_beat / 0.032).exp();
                        let boost = if bar_slot == 0 { 1.0 } else { 0.72 };
                        val += 0.9
                            * lvl
                            * boost
                            * env
                            * (2.0 * std::f64::consts::PI * 80.0 * dt_beat).sin();
                    }
                } else if dt_beat < 0.060 {
                    // Snare on 2 & 4
                    let env = (-dt_beat / 0.025).exp();
                    val += 0.65 * lvl * env * (2.0 * std::f64::consts::PI * 3000.0 * dt_beat).sin();
                }
                // Eighth-note noise hats
                let eighth_pos = cur_t / (beat_period * 0.5);
                let dt_eighth = (eighth_pos - eighth_pos.floor()) * (beat_period * 0.5);
                if dt_eighth < 0.025 {
                    noise_state ^= noise_state << 13;
                    noise_state ^= noise_state >> 7;
                    noise_state ^= noise_state << 17;
                    let n = ((noise_state as f64) / (u64::MAX as f64)) * 2.0 - 1.0;
                    let env = (-dt_eighth / 0.010).exp();
                    val += 0.28 * lvl * env * n;
                }
            }
            *slot = val.clamp(-1.0, 1.0) as f32;
        }
        chunks.push(chunk);
    }

    chunks
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_wav16(samples: &[i16], sr: u32, ch: u16) -> Vec<u8> {
        let data_len = (samples.len() * 2) as u32;
        let mut w = Vec::new();
        w.extend_from_slice(b"RIFF");
        w.extend_from_slice(&(36 + data_len).to_le_bytes());
        w.extend_from_slice(b"WAVEfmt ");
        w.extend_from_slice(&16u32.to_le_bytes());
        w.extend_from_slice(&1u16.to_le_bytes());
        w.extend_from_slice(&ch.to_le_bytes());
        w.extend_from_slice(&sr.to_le_bytes());
        w.extend_from_slice(&(sr * ch as u32 * 2).to_le_bytes());
        w.extend_from_slice(&(ch * 2).to_le_bytes());
        w.extend_from_slice(&16u16.to_le_bytes());
        w.extend_from_slice(b"data");
        w.extend_from_slice(&data_len.to_le_bytes());
        for s in samples {
            w.extend_from_slice(&s.to_le_bytes());
        }
        w
    }

    #[test]
    fn symphonia_path_decodes_generated_wav_and_matches_native_wav_parser() {
        let chunks = generate_synthetic_drum_track_chunks(44_100, 120.0, 6.0, 0.1);
        let pcm: Vec<i16> = chunks
            .iter()
            .flatten()
            .map(|s| (s * 32767.0) as i16)
            .collect();
        let wav = make_wav16(&pcm, 44_100, 1);
        let sym = analyze_audio_bytes_symphonia(&wav, 0.65).unwrap();
        let native = analyze_wav_bytes_streaming(&wav, 0.65).unwrap();
        assert_eq!(sym.sample_rate, 44_100);
        assert!(
            (sym.duration_sec - 6.0).abs() < 0.05,
            "{}",
            sym.duration_sec
        );
        assert!((sym.duration_sec - native.duration_sec).abs() < 0.01);
        assert!(!sym.transients.is_empty());
        assert_eq!(sym.sha256, native.sha256);
    }

    #[test]
    fn symphonia_path_rejects_garbage_bytes() {
        assert!(analyze_audio_bytes_symphonia(b"not audio at all, definitely", 0.5).is_err());
        assert!(decode_mono_pcm_symphonia(b"not audio at all, definitely").is_err());
    }

    #[test]
    fn decode_mono_pcm_symphonia_handles_mono_and_stereo_downmix() {
        let mono_in: Vec<i16> = (0..1024)
            .map(|i| if i % 2 == 0 { 16384 } else { -16384 })
            .collect();
        let wav_mono = make_wav16(&mono_in, 44_100, 1);
        let (pcm_m, sr_m) = decode_mono_pcm_symphonia(&wav_mono).unwrap();
        assert_eq!(sr_m, 44_100);
        assert_eq!(pcm_m.len(), 1024);
        assert!((pcm_m[0] - 0.5).abs() < 0.01);

        let stereo_in: Vec<i16> = vec![16384, -16384, 32767, 32767].repeat(128);
        let wav_stereo = make_wav16(&stereo_in, 48_000, 2);
        let (pcm_s, sr_s) = decode_mono_pcm_symphonia(&wav_stereo).unwrap();
        assert_eq!(sr_s, 48_000);
        assert_eq!(pcm_s.len(), 256);
        assert!(pcm_s[0].abs() < 0.01, "L+R cancel to ~0, got {}", pcm_s[0]);
        assert!(pcm_s[1] > 0.95, "L+R full scale -> ~1.0, got {}", pcm_s[1]);
    }

    #[test]
    fn interpolated_audio_clock_smooths_buffer_callbacks_handles_drift_and_clamps_negative_latency()
    {
        let clock = MockAudioClock::new();
        assert_eq!(clock.timeline_time_sec(100_000_000, 0.0), None);

        // Buffer chunk of 512 frames @ 48000 Hz = ~10.667 ms
        let sr = 48_000u32;
        let buf_ns = 10_666_667u64;
        clock.set_snapshot(Some(AudioCallbackSnapshot {
            samples_played: 0,
            sample_rate: sr,
            callback_instant_ns: 1_000_000_000,
            buffer_duration_ns: buf_ns,
            is_playing: true,
        }));

        // Initial audio latency offset -25 ms holds playhead at 0.0 while t < 0
        assert_eq!(clock.timeline_time_sec(1_005_000_000, -25.0), Some(0.0));

        // Simulated 44 Hz lighting polls within one 21.3 ms audio buffer remain smooth and clamped
        clock.set_snapshot(Some(AudioCallbackSnapshot {
            samples_played: 44_100,
            sample_rate: 44_100,
            callback_instant_ns: 2_000_000_000,
            buffer_duration_ns: 21_333_333,
            is_playing: true,
        }));

        let t0 = clock.timeline_time_sec(2_000_000_000, 5.0).unwrap();
        let t1 = clock.timeline_time_sec(2_010_000_000, 5.0).unwrap();
        let t2 = clock.timeline_time_sec(2_020_000_000, 5.0).unwrap();
        let t_late_stall = clock.timeline_time_sec(2_100_000_000, 5.0).unwrap();

        assert!((t0 - 1.005).abs() < 1e-6);
        assert!((t1 - 1.015).abs() < 1e-6);
        assert!((t2 - 1.025).abs() < 1e-6);
        // Past buffer_duration_ns, interpolation freezes instead of drifting away unboundedly
        assert!((t_late_stall - (1.005 + 0.021_333_333)).abs() < 1e-6);
    }

    #[test]
    fn streaming_detector_identifies_80hz_kick_and_3khz_snare_onsets_within_bounded_memory() {
        let sr = 44_100u32;
        let total_sec = 4.0f64;
        // Kick bursts at t = 0.50s and t = 2.00s (80 Hz); Snare bursts at t = 1.25s and t = 2.75s (3 kHz)
        let events = [(0.50f64, true), (1.25, false), (2.00, true), (2.75, false)];
        let total_frames = (total_sec * (sr as f64)) as usize;
        let mut chunks = Vec::new();
        for start in (0..total_frames).step_by(STREAM_CHUNK_FRAMES) {
            let end = (start + STREAM_CHUNK_FRAMES).min(total_frames);
            assert!(end - start <= STREAM_CHUNK_FRAMES);
            let mut buf = vec![0.0f32; end - start];
            for (i, slot) in buf.iter_mut().enumerate() {
                let t = ((start + i) as f64) / (sr as f64);
                let mut val = 0.0f64;
                for &(evt_t, is_kick) in &events {
                    let dt = t - evt_t;
                    if (0.0..0.08).contains(&dt) {
                        if is_kick {
                            val +=
                                (-dt / 0.03).exp() * (2.0 * std::f64::consts::PI * 80.0 * dt).sin();
                        } else {
                            val += (-dt / 0.025).exp()
                                * (2.0 * std::f64::consts::PI * 3000.0 * dt).sin();
                        }
                    }
                }
                *slot = val as f32;
            }
            chunks.push(buf);
        }

        let res = analyze_streaming_chunks(sr, 1, "synthetic_ks".into(), 0.65, chunks);
        let kicks: Vec<f64> = res
            .transients
            .iter()
            .filter(|m| m.band == TransientBand::Kick)
            .map(|m| m.time_sec)
            .collect();
        let snares: Vec<f64> = res
            .transients
            .iter()
            .filter(|m| m.band == TransientBand::Snare)
            .map(|m| m.time_sec)
            .collect();

        assert!(
            kicks.iter().any(|&t| (t - 0.50).abs() < 0.05),
            "kicks={kicks:?}"
        );
        assert!(
            kicks.iter().any(|&t| (t - 2.00).abs() < 0.05),
            "kicks={kicks:?}"
        );
        assert!(
            snares.iter().any(|&t| (t - 1.25).abs() < 0.05),
            "snares={snares:?}"
        );
        assert!(
            snares.iter().any(|&t| (t - 2.75).abs() < 0.05),
            "snares={snares:?}"
        );
        assert!(!waveform_size_exceeds_budget(&res));
    }

    fn waveform_size_exceeds_budget(res: &AudioAnalysisResult) -> bool {
        let bytes = res.waveform_peaks.len() * std::mem::size_of::<WaveformPeak>()
            + res.transients.len() * std::mem::size_of::<TransientMarker>();
        bytes >= 2 * 1024 * 1024
    }

    #[test]
    fn tempo_estimator_accurately_detects_120_bpm_and_128_bpm_and_seeds_grid_offset() {
        let sr = 44_100u32;

        let chunks_120 = generate_synthetic_drum_track_chunks(sr, 120.0, 12.0, 0.120);
        let res_120 = analyze_streaming_chunks(sr, 1, "hash_120".into(), 0.65, chunks_120);
        assert!(
            (res_120.estimated_bpm - 120.0).abs() <= 1.0,
            "expected ~120 BPM, got {}",
            res_120.estimated_bpm
        );
        assert!(
            (res_120.grid_offset_sec - 0.120).abs() < 0.05,
            "expected grid_offset near 0.120s, got {}",
            res_120.grid_offset_sec
        );

        let chunks_128 = generate_synthetic_drum_track_chunks(sr, 128.0, 12.0, 0.250);
        let res_128 = analyze_streaming_chunks(sr, 1, "hash_128".into(), 0.65, chunks_128);
        assert!(
            (res_128.estimated_bpm - 128.0).abs() <= 1.0,
            "expected ~128 BPM, got {}",
            res_128.estimated_bpm
        );
        assert!(
            (res_128.grid_offset_sec - 0.250).abs() < 0.05,
            "expected grid_offset near 0.250s, got {}",
            res_128.grid_offset_sec
        );

        let chunks_170 = generate_synthetic_drum_track_chunks(sr, 170.0, 12.0, 0.050);
        let res_170 = analyze_streaming_chunks(sr, 1, "hash_170".into(), 0.65, chunks_170);
        assert!(
            (res_170.estimated_bpm - 170.0).abs() <= 2.0,
            "expected ~170 BPM instead of half-time, got {}",
            res_170.estimated_bpm
        );

        let chunks_190 = generate_synthetic_drum_track_chunks(sr, 190.0, 12.0, 0.050);
        let res_190 = analyze_streaming_chunks(sr, 1, "hash_190".into(), 0.65, chunks_190);
        assert!(
            (res_190.estimated_bpm - 190.0).abs() <= 2.0,
            "expected ~190 BPM instead of half-time, got {}",
            res_190.estimated_bpm
        );

        let chunks_200 = generate_synthetic_drum_track_chunks(sr, 200.0, 12.0, 0.050);
        let res_200 = analyze_streaming_chunks(sr, 1, "hash_200".into(), 0.65, chunks_200);
        assert!(
            (res_200.estimated_bpm - 200.0).abs() <= 2.0,
            "expected ~200 BPM instead of half-time, got {}",
            res_200.estimated_bpm
        );

        let chunks_100 = generate_synthetic_drum_track_chunks(sr, 100.0, 12.0, 0.050);
        let res_100 = analyze_streaming_chunks(sr, 1, "hash_100".into(), 0.65, chunks_100);
        assert!(
            (res_100.estimated_bpm - 100.0).abs() <= 2.0,
            "expected ~100 BPM, got {}",
            res_100.estimated_bpm
        );
    }

    #[test]
    fn analysis_cache_returns_cached_result_on_unchanged_sha256_hash() {
        let mut cache = AudioAnalysisCache::new();
        let chunks = generate_synthetic_drum_track_chunks(44_100, 120.0, 6.0, 0.0);
        let first = analyze_streaming_chunks(44_100, 1, "same_sha256".into(), 0.65, chunks);
        cache.insert(0.65, first.clone());

        assert_eq!(cache.cache_hits, 0);
        let hit = cache.get("same_sha256", 0.65).expect("expected cache hit");
        assert_eq!(hit, first);
        assert_eq!(cache.cache_hits, 1);
        assert!(cache.get("different_sha256", 0.65).is_none());
    }

    #[test]
    fn track_energy_cache_tracks_hits_and_evicts_oldest_on_9th_entry() {
        let mut cache = AudioAnalysisCache::new();
        let make = |k: &str| track_energy::TrackEnergyAnalysis {
            cache_key: k.to_string(),
            sample_rate: 44100,
            duration_sec: 1.0,
            frame_hop_sec: 0.1,
            energy: vec![0.5; 10],
            rms_dbfs: vec![-20.0; 10],
            estimated_bpm: 120.0,
            grid_offset_sec: 0.0,
            downbeat_confidence: 0.5,
            phrase_offset_bars: 0,
            transients: Vec::new(),
            waveform_peaks: Vec::new(),
        };

        for i in 1..=8 {
            cache.insert_track_energy(make(&format!("k_{i}")));
        }
        assert!(cache.get_track_energy("k_1").is_some());
        assert_eq!(cache.track_energy_cache_hits, 1);

        // 9th entry evicts oldest insertion ("k_1")
        cache.insert_track_energy(make("k_9"));
        assert!(cache.get_track_energy("k_1").is_none());
        assert!(cache.get_track_energy("k_2").is_some());
        assert!(cache.get_track_energy("k_9").is_some());
        assert_eq!(cache.track_energy_cache_hits, 3);
    }

    #[test]
    fn fft_real_1024_matches_complex_fft_across_all_bins() {
        let mut real_in = [0.0f32; FFT_SIZE];
        let mut full_buf = [Complex { re: 0.0, im: 0.0 }; FFT_SIZE];
        for i in 0..FFT_SIZE {
            let t = (i as f32) / (FFT_SIZE as f32);
            let s = 0.6 * (2.0 * PI * 7.0 * t).sin()
                + 0.35 * (2.0 * PI * 53.0 * t + 0.7).cos()
                + 0.15 * (2.0 * PI * 211.0 * t - 1.2).sin()
                + ((i * 37) % 19) as f32 * 0.01;
            real_in[i] = s;
            full_buf[i] = Complex { re: s, im: 0.0 };
        }
        fft_in_place(&mut full_buf);
        let mut r2c_out = [Complex { re: 0.0, im: 0.0 }; HALF_FFT_SIZE];
        fft_real_1024(&real_in, &mut r2c_out);

        for k in 0..HALF_FFT_SIZE {
            let dre = (r2c_out[k].re - full_buf[k].re).abs();
            let dim = (r2c_out[k].im - full_buf[k].im).abs();
            assert!(
                dre < 1e-3 && dim < 1e-3,
                "bin {k} mismatch: r2c=({}, {}), full=({}, {})",
                r2c_out[k].re,
                r2c_out[k].im,
                full_buf[k].re,
                full_buf[k].im
            );
        }
    }

    #[test]
    fn audio_analysis_cache_overwrite_at_capacity_preserves_all_entries() {
        let mut cache = AudioAnalysisCache::new();
        let make = |sha: &str| AudioAnalysisResult {
            sha256: sha.to_string(),
            sample_rate: 44_100,
            duration_sec: 10.0,
            estimated_bpm: 120.0,
            grid_offset_sec: 0.0,
            transients: Vec::new(),
            waveform_peaks: Vec::new(),
            waveform_band_peaks: Vec::new(),
        };

        for i in 0..32 {
            cache.insert(0.5, make(&format!("sha_{i:02}")));
        }

        // Re-inserting an existing key at full capacity (32) must not evict another key
        cache.insert(0.5, make("sha_00"));

        for i in 0..32 {
            let key = format!("sha_{i:02}");
            assert!(
                cache.get(&key, 0.5).is_some(),
                "expected key {key} to remain cached after overwriting existing key at capacity"
            );
        }
    }

    #[test]
    fn extracts_three_band_spectral_waveform_peaks_accurately() {
        let sr = 44_100u32;
        let dur_sec = 1.0f32;
        let total = (sr as f32 * dur_sec) as usize;
        let make_sine = |freq_hz: f32| -> Vec<Vec<f32>> {
            let samples: Vec<f32> = (0..total)
                .map(|i| (2.0 * PI * freq_hz * (i as f32) / (sr as f32)).sin() * 0.8)
                .collect();
            samples
                .chunks(STREAM_CHUNK_FRAMES)
                .map(|c| c.to_vec())
                .collect()
        };

        let low_res = analyze_streaming_chunks(sr, 1, "low80".into(), 0.5, make_sine(80.0));
        let mid_res = analyze_streaming_chunks(sr, 1, "mid1k".into(), 0.5, make_sine(1000.0));
        let high_res = analyze_streaming_chunks(sr, 1, "hi6k".into(), 0.5, make_sine(6000.0));

        assert_eq!(
            low_res.waveform_band_peaks.len(),
            low_res.waveform_peaks.len()
        );
        assert_eq!(
            mid_res.waveform_band_peaks.len(),
            mid_res.waveform_peaks.len()
        );
        assert_eq!(
            high_res.waveform_band_peaks.len(),
            high_res.waveform_peaks.len()
        );

        // Inspect steady-state midpoint bin
        let low_mid_bin = low_res.waveform_band_peaks[low_res.waveform_band_peaks.len() / 2];
        assert!(
            low_mid_bin.low > low_mid_bin.mid * 2.0 && low_mid_bin.low > low_mid_bin.high * 5.0,
            "80 Hz sine should dominate low band: {:?}",
            low_mid_bin
        );

        let mid_mid_bin = mid_res.waveform_band_peaks[mid_res.waveform_band_peaks.len() / 2];
        assert!(
            mid_mid_bin.mid > mid_mid_bin.low * 2.0 && mid_mid_bin.mid > mid_mid_bin.high * 2.0,
            "1000 Hz sine should dominate mid band: {:?}",
            mid_mid_bin
        );

        let high_mid_bin = high_res.waveform_band_peaks[high_res.waveform_band_peaks.len() / 2];
        assert!(
            high_mid_bin.high > high_mid_bin.mid * 2.0
                && high_mid_bin.high > high_mid_bin.low * 10.0,
            "6000 Hz sine should dominate high band: {:?}",
            high_mid_bin
        );
    }
}
