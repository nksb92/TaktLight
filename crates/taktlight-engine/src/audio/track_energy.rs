use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::energy::{BASE_COMPOSITE_WEIGHTS, MAX_ONSETS_PER_SEC};
use super::{
    build_hann_window, estimate_bpm_autocorrelation, fft_real_1024, pick_transients, Complex,
    TransientBand, TransientMarker, WaveformPeak, FFT_SIZE, HIGH_HOP_SAMPLES,
    LOW_DECIMATION_FACTOR,
};

pub const ENERGY_FRAME_HOP_SEC: f64 = 0.1;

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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TrackEnergyAnalysis {
    pub cache_key: String,
    pub sample_rate: u32,
    pub duration_sec: f64,
    pub frame_hop_sec: f64,
    pub energy: Vec<f32>,
    pub rms_dbfs: Vec<f32>,
    pub estimated_bpm: f32,
    pub grid_offset_sec: f64,
    pub downbeat_confidence: f32,
    pub phrase_offset_bars: u8,
    pub transients: Vec<TransientMarker>,
    pub waveform_peaks: Vec<WaveformPeak>,
}

/// Forward-then-backward single-pole EMA for zero-phase smoothing.
pub(crate) fn zero_phase_smooth(values: &[f32], tau_sec: f64, hop_sec: f64) -> Vec<f32> {
    let n = values.len();
    if n == 0 {
        return Vec::new();
    }
    if n == 1 || tau_sec <= 1e-9 {
        return values.iter().map(|&v| v.clamp(0.0, 1.0)).collect();
    }
    let alpha = (1.0 - (-hop_sec / tau_sec).exp()) as f32;
    let mut fwd = vec![0.0f32; n];
    fwd[0] = values[0];
    for i in 1..n {
        fwd[i] = fwd[i - 1] + alpha * (values[i] - fwd[i - 1]);
    }
    let mut out = vec![0.0f32; n];
    out[n - 1] = fwd[n - 1];
    for i in (0..n - 1).rev() {
        out[i] = out[i + 1] + alpha * (fwd[i] - out[i + 1]);
    }
    for v in &mut out {
        *v = v.clamp(0.0, 1.0);
    }
    out
}

fn percentile_sorted(sorted: &[f32], p: f32) -> f32 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx_f = p.clamp(0.0, 1.0) * ((sorted.len() - 1) as f32);
    let lo = idx_f.floor() as usize;
    let hi = idx_f.ceil() as usize;
    if lo == hi {
        sorted[lo]
    } else {
        let frac = idx_f - (lo as f32);
        sorted[lo] + frac * (sorted[hi] - sorted[lo])
    }
}

fn compute_pcm_cache_key(mono_pcm: &[f32], sample_rate: u32, sensitivity: f32) -> String {
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 4096];
    for chunk in mono_pcm.chunks(1024) {
        for (i, &s) in chunk.iter().enumerate() {
            buf[i * 4..i * 4 + 4].copy_from_slice(&s.to_le_bytes());
        }
        hasher.update(&buf[..chunk.len() * 4]);
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2 + 20);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    let sens_q = (sensitivity.clamp(0.0, 1.0) * 1000.0).round() as u32;
    format!("{hex}:{sample_rate}:{sens_q}")
}

pub fn analyze_track_energy(
    mono_pcm: &[f32],
    sample_rate: u32,
    transient_sensitivity: f32,
) -> TrackEnergyAnalysis {
    let sr = sample_rate.max(8000);
    let sensitivity = transient_sensitivity.clamp(0.0, 1.0);
    let cache_key = compute_pcm_cache_key(mono_pcm, sr, sensitivity);
    analyze_track_energy_with_key(mono_pcm, sr, sensitivity, cache_key)
}

/// Fused single-pass offline track energy, transient, BPM, downbeat, and phrase analysis.
/// Reuses a precomputed `cache_key` to avoid redundant SHA-256 passes over large PCM buffers.
pub fn analyze_track_energy_with_key(
    mono_pcm: &[f32],
    sample_rate: u32,
    transient_sensitivity: f32,
    cache_key: String,
) -> TrackEnergyAnalysis {
    let sr = sample_rate.max(8000);
    let sr_f64 = sr as f64;
    let sr_f32 = sr as f32;
    let sensitivity = transient_sensitivity.clamp(0.0, 1.0);
    let duration_sec = (mono_pcm.len() as f64) / sr_f64;
    let num_frames = (duration_sec / ENERGY_FRAME_HOP_SEC).ceil().max(1.0) as usize;

    if mono_pcm.is_empty() {
        return TrackEnergyAnalysis {
            cache_key,
            sample_rate: sr,
            duration_sec: 0.0,
            frame_hop_sec: ENERGY_FRAME_HOP_SEC,
            energy: vec![0.0; num_frames],
            rms_dbfs: vec![-120.0; num_frames],
            estimated_bpm: 120.0,
            grid_offset_sec: 0.0,
            downbeat_confidence: 0.0,
            phrase_offset_bars: 0,
            transients: Vec::new(),
            waveform_peaks: Vec::new(),
        };
    }

    // 1. Fused single-pass dual-rate R2C FFT (transients + waveform peaks + RMS/bass/mid/high)
    const HALF_FFT: usize = FFT_SIZE / 2;
    const AA_TAPS: [f32; 7] = [0.04, 0.11, 0.21, 0.28, 0.21, 0.11, 0.04];
    const BLOCK_LEN: usize = 1024;
    const REACTION_SPEED: f32 = 0.35;

    let window = build_hann_window();
    let low_sr_f64 = sr_f64 / (LOW_DECIMATION_FACTOR as f64);
    let low_sr_f32 = low_sr_f64 as f32;

    // Bin ranges for transient spectral flux (identical to StreamingBandAnalyzer)
    let low_bin_hz_f64 = low_sr_f64 / (FFT_SIZE as f64);
    let kick_bin_lo = ((40.0 / low_bin_hz_f64).floor() as usize).max(1);
    let kick_bin_hi = ((140.0 / low_bin_hz_f64).ceil() as usize).min(HALF_FFT - 1);

    let high_bin_hz_f64 = sr_f64 / (FFT_SIZE as f64);
    let snare_bin_lo = ((1500.0 / high_bin_hz_f64).floor() as usize).max(1);
    let snare_bin_hi = ((8000.0 / high_bin_hz_f64).ceil() as usize).min(HALF_FFT - 1);

    // Bin ranges for band energy extraction (identical to LiveAudioAnalyzer)
    let low_hz_per_bin = low_sr_f32 / (FFT_SIZE as f32);
    let sub_lo = ((30.0 / low_hz_per_bin).floor() as usize).clamp(1, HALF_FFT - 2);
    let sub_hi = ((130.0 / low_hz_per_bin).ceil() as usize).clamp(sub_lo + 1, HALF_FFT - 1);
    let low_bins_f = (sub_hi - sub_lo + 1) as f32;

    let hz_per_bin = sr_f32 / (FFT_SIZE as f32);
    let lm_lo = ((130.0 / hz_per_bin).floor() as usize).clamp(1, HALF_FFT - 4);
    let lm_hi = ((500.0 / hz_per_bin).ceil() as usize).clamp(lm_lo + 1, HALF_FFT - 3);
    let mid_lo = ((500.0 / hz_per_bin).floor() as usize).clamp(lm_hi, HALF_FFT - 3);
    let mid_hi = ((2500.0 / hz_per_bin).ceil() as usize).clamp(mid_lo + 1, HALF_FFT - 2);
    let hi_lo = ((2500.0 / hz_per_bin).floor() as usize).clamp(mid_hi, HALF_FFT - 2);
    let hi_hi = ((12000.0 / hz_per_bin).ceil() as usize).clamp(hi_lo + 1, HALF_FFT - 1);
    let lm_bins_f = (lm_hi - lm_lo + 1) as f32;
    let mid_bins_f = (mid_hi - mid_lo + 1) as f32;
    let hi_bins_f = (hi_hi - hi_lo + 1) as f32;

    let low_scan_lo = kick_bin_lo.min(sub_lo);
    let low_scan_hi = kick_bin_hi.max(sub_hi);
    let high_scan_lo = snare_bin_lo.min(lm_lo).min(mid_lo).min(hi_lo);
    let high_scan_hi = snare_bin_hi.max(lm_hi).max(mid_hi).max(hi_hi);

    let norm_scale = (FFT_SIZE as f32) * 0.25;
    let inv_norm_scale = 1.0 / norm_scale;

    let hop_dur = (HIGH_HOP_SAMPLES as f64) / sr_f64;
    let band_up_alpha = (1.0 - (-hop_dur / 0.010).exp()).clamp(0.0, 1.0) as f32;
    let band_down_alpha = (1.0 - (-hop_dur / 0.045).exp()).clamp(0.0, 1.0) as f32;

    let tau_attack = (0.11 - (REACTION_SPEED as f64) * 0.095).clamp(0.012, 0.14);
    let tau_release = (0.30 - (REACTION_SPEED as f64) * 0.255).clamp(0.035, 0.35);

    let full_half_win = (FFT_SIZE as f64 * 0.5) / sr_f64;
    let low_half_win = (FFT_SIZE as f64 * (LOW_DECIMATION_FACTOR as f64) * 0.5) / sr_f64;
    let group_delay =
        0.50 * low_half_win + 0.50 * full_half_win + (HIGH_HOP_SAMPLES as f64) / sr_f64;

    let mut high_ring = [0.0f32; FFT_SIZE];
    let mut high_write_pos = 0usize;
    let mut high_filled = 0usize;
    let mut high_total_samples: u64 = 0;

    let mut low_ring = [0.0f32; FFT_SIZE];
    let mut low_write_pos = 0usize;
    let mut low_filled = 0usize;
    let mut low_total_samples: u64 = 0;

    let mut aa_hist = [0.0f32; 7];
    let mut aa_phase = 0usize;

    let mut prev_low_mag = [0.0f32; HALF_FFT];
    let mut prev_high_mag = [0.0f32; HALF_FFT];
    let mut real_buf = [0.0f32; FFT_SIZE];
    let mut fft_out = [Complex { re: 0.0, im: 0.0 }; HALF_FFT];

    let est_hops = mono_pcm.len() / HIGH_HOP_SAMPLES + 1;
    let mut low_flux = Vec::with_capacity(est_hops);
    let mut low_times = Vec::with_capacity(est_hops);
    let mut high_flux = Vec::with_capacity(est_hops);
    let mut high_times = Vec::with_capacity(est_hops);

    let samples_per_peak = ((sr as usize) / 100).max(1);
    let mut cur_min = f32::INFINITY;
    let mut cur_max = f32::NEG_INFINITY;
    let mut cur_peak_count = 0usize;
    let mut waveform_peaks = Vec::with_capacity(mono_pcm.len() / samples_per_peak + 2);

    let mut rms_sum = vec![0.0f64; num_frames];
    let mut bass_sum = vec![0.0f64; num_frames];
    let mut mid_sum = vec![0.0f64; num_frames];
    let mut high_sum = vec![0.0f64; num_frames];
    let mut block_count = vec![0u32; num_frames];

    let mut rms_smooth = 0.0f32;
    let mut bass_energy = 0.0f32;
    let mut mid_energy = 0.0f32;
    let mut high_energy = 0.0f32;

    let mut samples_since_hop = 0usize;
    let mut block_sum_sq = 0.0f32;
    let mut block_samples = 0usize;
    let mut sample_idx = 0usize;

    for &raw in mono_pcm {
        sample_idx += 1;
        let s = if raw.is_finite() { raw } else { 0.0 };

        // Waveform peaks (raw PCM)
        cur_min = cur_min.min(s);
        cur_max = cur_max.max(s);
        cur_peak_count += 1;
        if cur_peak_count >= samples_per_peak {
            waveform_peaks.push(WaveformPeak {
                min: cur_min,
                max: cur_max,
            });
            cur_min = f32::INFINITY;
            cur_max = f32::NEG_INFINITY;
            cur_peak_count = 0;
        }

        // Soft-knee limited RMS accumulation (matches LiveAudioAnalyzer gain=1.0)
        let s_lim = soft_knee_limit(s);
        block_sum_sq += s_lim * s_lim;
        block_samples += 1;

        // Full-rate ring
        high_ring[high_write_pos] = s;
        high_write_pos = (high_write_pos + 1) & (FFT_SIZE - 1);
        if high_filled < FFT_SIZE {
            high_filled += 1;
        }
        high_total_samples += 1;

        // Anti-aliased 4:1 decimator feeding low-rate ring
        aa_hist.copy_within(1.., 0);
        aa_hist[6] = s;
        aa_phase += 1;
        if aa_phase >= LOW_DECIMATION_FACTOR {
            aa_phase = 0;
            let decimated = AA_TAPS[0] * aa_hist[0]
                + AA_TAPS[1] * aa_hist[1]
                + AA_TAPS[2] * aa_hist[2]
                + AA_TAPS[3] * aa_hist[3]
                + AA_TAPS[4] * aa_hist[4]
                + AA_TAPS[5] * aa_hist[5]
                + AA_TAPS[6] * aa_hist[6];
            low_ring[low_write_pos] = decimated;
            low_write_pos = (low_write_pos + 1) & (FFT_SIZE - 1);
            if low_filled < FFT_SIZE {
                low_filled += 1;
            }
            low_total_samples += 1;
        }

        samples_since_hop += 1;
        if samples_since_hop >= HIGH_HOP_SAMPLES {
            samples_since_hop = 0;

            // --- Low-band R2C FFT (bass energy + kick transient flux) ---
            let low_start = low_write_pos;
            let low_first = FFT_SIZE - low_start;
            for i in 0..low_first {
                real_buf[i] = low_ring[low_start + i] * window[i];
            }
            for i in 0..low_start {
                real_buf[low_first + i] = low_ring[i] * window[low_first + i];
            }
            fft_real_1024(&real_buf, &mut fft_out);

            let mut low_mag_sum = 0.0f32;
            let mut kick_pos_flux = 0.0f32;
            let emit_low_flux = low_filled == FFT_SIZE;
            for bin in low_scan_lo..=low_scan_hi {
                let c = fft_out[bin];
                let mag_raw = (c.re * c.re + c.im * c.im).sqrt();
                if bin >= sub_lo && bin <= sub_hi {
                    low_mag_sum += mag_raw * inv_norm_scale;
                }
                if emit_low_flux && bin >= kick_bin_lo && bin <= kick_bin_hi {
                    let diff = mag_raw - prev_low_mag[bin];
                    if diff > 0.0 {
                        kick_pos_flux += diff;
                    }
                    prev_low_mag[bin] = mag_raw;
                }
            }
            if emit_low_flux {
                let center_sample = low_total_samples.saturating_sub(HALF_FFT as u64);
                low_flux.push(kick_pos_flux);
                low_times.push((center_sample as f64) / low_sr_f64);
            }

            // --- Full-rate R2C FFT (mid/high energy + snare transient flux) ---
            let high_start = high_write_pos;
            let high_first = FFT_SIZE - high_start;
            for i in 0..high_first {
                real_buf[i] = high_ring[high_start + i] * window[i];
            }
            for i in 0..high_start {
                real_buf[high_first + i] = high_ring[i] * window[high_first + i];
            }
            fft_real_1024(&real_buf, &mut fft_out);

            let mut lm_mag_sum = 0.0f32;
            let mut mid_mag_sum = 0.0f32;
            let mut hi_mag_sum = 0.0f32;
            let mut snare_pos_flux = 0.0f32;
            let emit_high_flux = high_filled == FFT_SIZE;
            for bin in high_scan_lo..=high_scan_hi {
                let c = fft_out[bin];
                let mag_raw = (c.re * c.re + c.im * c.im).sqrt();
                let mag_norm = mag_raw * inv_norm_scale;
                if bin >= lm_lo && bin <= lm_hi {
                    lm_mag_sum += mag_norm;
                } else if bin >= mid_lo && bin <= mid_hi {
                    mid_mag_sum += mag_norm;
                }
                if bin >= hi_lo && bin <= hi_hi {
                    hi_mag_sum += mag_norm;
                }
                if emit_high_flux && bin >= snare_bin_lo && bin <= snare_bin_hi {
                    let diff = mag_raw - prev_high_mag[bin];
                    if diff > 0.0 {
                        snare_pos_flux += diff;
                    }
                    prev_high_mag[bin] = mag_raw;
                }
            }
            if emit_high_flux {
                let center_sample = high_total_samples.saturating_sub(HALF_FFT as u64);
                high_flux.push(snare_pos_flux);
                high_times.push((center_sample as f64) / sr_f64);
            }

            // Band energy attack/release smoothing (identical to LiveAudioAnalyzer)
            let bass_inst = (low_mag_sum / low_bins_f * 2.5).clamp(0.0, 1.0);
            let mid_inst = (0.35 * (lm_mag_sum / lm_bins_f * 3.5)
                + 0.65 * (mid_mag_sum / mid_bins_f * 5.0))
                .clamp(0.0, 1.0);
            let high_inst = (hi_mag_sum / hi_bins_f * 9.0).clamp(0.0, 1.0);

            let bass_alpha = if bass_inst > bass_energy {
                band_up_alpha
            } else {
                band_down_alpha
            };
            let mid_alpha = if mid_inst > mid_energy {
                band_up_alpha
            } else {
                band_down_alpha
            };
            let high_alpha = if high_inst > high_energy {
                band_up_alpha
            } else {
                band_down_alpha
            };
            bass_energy = (bass_energy + bass_alpha * (bass_inst - bass_energy)).clamp(0.0, 1.0);
            mid_energy = (mid_energy + mid_alpha * (mid_inst - mid_energy)).clamp(0.0, 1.0);
            high_energy = (high_energy + high_alpha * (high_inst - high_energy)).clamp(0.0, 1.0);
        }

        if block_samples >= BLOCK_LEN {
            let chunk_dur = (block_samples as f64) / sr_f64;
            let rms_raw = (block_sum_sq / (block_samples as f32))
                .sqrt()
                .clamp(0.0, 1.0);
            let tau_rms = if rms_raw > rms_smooth {
                tau_attack
            } else {
                tau_release
            };
            let alpha = (1.0 - (-chunk_dur / tau_rms).exp()).clamp(0.0, 1.0) as f32;
            rms_smooth += alpha * (rms_raw - rms_smooth);

            let t_block_end_sec = (sample_idx as f64) / sr_f64;
            let t_shifted = (t_block_end_sec - group_delay).max(0.0);
            let f_idx = ((t_shifted / ENERGY_FRAME_HOP_SEC).floor() as usize).min(num_frames - 1);
            rms_sum[f_idx] += rms_smooth.clamp(0.0, 1.0) as f64;
            bass_sum[f_idx] += bass_energy as f64;
            mid_sum[f_idx] += mid_energy as f64;
            high_sum[f_idx] += high_energy as f64;
            block_count[f_idx] += 1;

            block_sum_sq = 0.0;
            block_samples = 0;
        }
    }

    if block_samples > 0 {
        let chunk_dur = (block_samples as f64) / sr_f64;
        let rms_raw = (block_sum_sq / (block_samples as f32))
            .sqrt()
            .clamp(0.0, 1.0);
        let tau_rms = if rms_raw > rms_smooth {
            tau_attack
        } else {
            tau_release
        };
        let alpha = (1.0 - (-chunk_dur / tau_rms).exp()).clamp(0.0, 1.0) as f32;
        rms_smooth += alpha * (rms_raw - rms_smooth);

        let t_block_end_sec = (sample_idx as f64) / sr_f64;
        let t_shifted = (t_block_end_sec - group_delay).max(0.0);
        let f_idx = ((t_shifted / ENERGY_FRAME_HOP_SEC).floor() as usize).min(num_frames - 1);
        rms_sum[f_idx] += rms_smooth.clamp(0.0, 1.0) as f64;
        bass_sum[f_idx] += bass_energy as f64;
        mid_sum[f_idx] += mid_energy as f64;
        high_sum[f_idx] += high_energy as f64;
        block_count[f_idx] += 1;
    }

    if cur_peak_count > 0 {
        waveform_peaks.push(WaveformPeak {
            min: cur_min,
            max: cur_max,
        });
    }

    // 2. Transients & BPM from single-pass spectral flux
    let mut kicks_vec = pick_transients(&low_flux, &low_times, TransientBand::Kick, sensitivity);
    let mut snares_vec =
        pick_transients(&high_flux, &high_times, TransientBand::Snare, sensitivity);
    let first_kick_sec = kicks_vec.first().map(|k| k.time_sec).unwrap_or(0.0);

    let estimated_bpm = estimate_bpm_autocorrelation(
        &low_flux,
        &low_times,
        &high_flux,
        &high_times,
        duration_sec,
        hop_dur,
    )
    .clamp(60.0, 230.0);

    let mut transients = Vec::with_capacity(kicks_vec.len() + snares_vec.len());
    transients.append(&mut kicks_vec);
    transients.append(&mut snares_vec);
    transients.sort_by(|a, b| a.time_sec.total_cmp(&b.time_sec));

    // 3. Frame binning + onset density
    let mut onset_counts = vec![0u32; num_frames];
    for tr in &transients {
        if tr.time_sec >= 0.0 {
            let idx = ((tr.time_sec / ENERGY_FRAME_HOP_SEC).floor() as usize).min(num_frames - 1);
            onset_counts[idx] += 1;
        }
    }

    // Prefix sum for O(1) centered 2.5s window (25 frames: +/-12 frames)
    let mut onset_prefix = vec![0u32; num_frames + 1];
    for i in 0..num_frames {
        onset_prefix[i + 1] = onset_prefix[i] + onset_counts[i];
    }

    let mut rms_dbfs = vec![-120.0f32; num_frames];
    let mut composite = vec![0.0f32; num_frames];
    let half_win = ((2.5 / ENERGY_FRAME_HOP_SEC) * 0.5).floor() as usize; // 12

    for i in 0..num_frames {
        let cnt = block_count[i];
        let (rms, bass, mid, high) = if cnt > 0 {
            let inv = 1.0 / (cnt as f64);
            (
                (rms_sum[i] * inv) as f32,
                (bass_sum[i] * inv) as f32,
                (mid_sum[i] * inv) as f32,
                (high_sum[i] * inv) as f32,
            )
        } else {
            (0.0, 0.0, 0.0, 0.0)
        };

        rms_dbfs[i] = 20.0 * rms.max(1e-6).log10();

        let lo = i.saturating_sub(half_win);
        let hi = (i + half_win + 1).min(num_frames);
        let onsets_in_win = onset_prefix[hi] - onset_prefix[lo];
        let onset_density = ((onsets_in_win as f32) / 2.5 / MAX_ONSETS_PER_SEC).clamp(0.0, 1.0);

        // 4. Composite score with BASE_COMPOSITE_WEIGHTS
        composite[i] = (BASE_COMPOSITE_WEIGHTS[0] * rms
            + BASE_COMPOSITE_WEIGHTS[1] * bass
            + BASE_COMPOSITE_WEIGHTS[2] * mid
            + BASE_COMPOSITE_WEIGHTS[3] * high
            + BASE_COMPOSITE_WEIGHTS[4] * onset_density)
            .clamp(0.0, 1.0);
    }

    // 5. Global normalization (full lookahead) over frames with rms_dbfs > -55
    let mut active_vals: Vec<f32> = composite
        .iter()
        .zip(rms_dbfs.iter())
        .filter(|(_, &db)| db > -55.0)
        .map(|(&c, _)| c)
        .collect();

    let normalized = if active_vals.is_empty() {
        vec![0.0f32; num_frames]
    } else {
        active_vals.sort_by(|a, b| a.total_cmp(b));
        let p5 = percentile_sorted(&active_vals, 0.05);
        let p95 = percentile_sorted(&active_vals, 0.95);
        let span = (p95 - p5).max(0.05);
        composite
            .iter()
            .zip(rms_dbfs.iter())
            .map(|(&x, &db)| {
                if db <= -55.0 {
                    0.0
                } else {
                    ((x - p5) / span).clamp(0.0, 1.0)
                }
            })
            .collect()
    };

    // 6. Zero-phase smoothing (tau = 0.75 s)
    let energy = zero_phase_smooth(&normalized, 0.75, ENERGY_FRAME_HOP_SEC);

    // 8. Downbeat estimation
    let beat_period = 60.0 / (estimated_bpm as f64);
    let kicks: Vec<&TransientMarker> = transients
        .iter()
        .filter(|t| t.band == TransientBand::Kick)
        .collect();

    let (grid_offset_sec, downbeat_confidence) = if let Some(first_kick) = kicks.first() {
        let anchor = first_kick.time_sec;
        let max_beats = ((duration_sec - anchor).max(0.0) / beat_period).ceil() as usize + 1;
        let mut scores = [0.0f64; 4];
        for k in 0..4usize {
            let mut score = 0.0f64;
            let mut beat_idx = k;
            while beat_idx < max_beats {
                let t_beat = anchor + (beat_idx as f64) * beat_period;
                if t_beat > duration_sec {
                    break;
                }
                // Sum kick strengths within 70 ms using sorted binary search
                let start = kicks.partition_point(|kick| kick.time_sec < t_beat - 0.070);
                for kick in &kicks[start..] {
                    if kick.time_sec > t_beat + 0.070 {
                        break;
                    }
                    score += kick.strength as f64;
                }
                // Plus 0.5 * positive energy rise at those beats
                let f_idx = ((t_beat / ENERGY_FRAME_HOP_SEC).floor() as usize).min(num_frames - 1);
                if f_idx > 0 {
                    let rise = (energy[f_idx] - energy[f_idx - 1]).max(0.0) as f64;
                    score += 0.5 * rise;
                }
                beat_idx += 4;
            }
            scores[k] = score;
        }
        let mut best_k = 0usize;
        let mut best_score = scores[0];
        let mut second_best = f64::NEG_INFINITY;
        for (k, &sc) in scores.iter().enumerate() {
            if sc > best_score {
                second_best = best_score;
                best_score = sc;
                best_k = k;
            } else if k != best_k && sc > second_best {
                second_best = sc;
            }
        }
        let bar_dur = 4.0 * beat_period;
        let raw_offset = anchor + (best_k as f64) * beat_period;
        let wrapped = raw_offset.rem_euclid(bar_dur);
        let conf = if best_score > 1e-6 && second_best.is_finite() {
            ((best_score - second_best) / best_score.max(1e-6)).clamp(0.0, 1.0) as f32
        } else {
            0.0
        };
        (wrapped, conf)
    } else {
        (first_kick_sec.max(0.0), 0.0)
    };

    // 9. Phrase offset (0..8)
    let bar_dur = 4.0 * beat_period;
    let num_bars = ((duration_sec - grid_offset_sec).max(0.0) / bar_dur).ceil() as usize;
    let mut bar_energy = Vec::with_capacity(num_bars);
    for b in 0..num_bars {
        let t0 = (grid_offset_sec + (b as f64) * bar_dur).max(0.0);
        let t1 = (t0 + bar_dur).min(duration_sec);
        let f0 = ((t0 / ENERGY_FRAME_HOP_SEC).floor() as usize).min(num_frames - 1);
        let f1 = ((t1 / ENERGY_FRAME_HOP_SEC).ceil() as usize).clamp(f0 + 1, num_frames);
        let mean = energy[f0..f1].iter().sum::<f32>() / ((f1 - f0) as f32);
        bar_energy.push(mean);
    }

    let mut best_p = 0u8;
    let mut best_p_score = -1.0f64;
    if bar_energy.len() > 1 {
        for p in 0..8usize {
            let mut sc = 0.0f64;
            for i in 1..bar_energy.len() {
                if (i + 8 - p) % 8 == 0 {
                    sc += (bar_energy[i] - bar_energy[i - 1]).abs() as f64;
                }
            }
            if sc > best_p_score {
                best_p_score = sc;
                best_p = p as u8;
            }
        }
    }

    TrackEnergyAnalysis {
        cache_key,
        sample_rate: sr,
        duration_sec,
        frame_hop_sec: ENERGY_FRAME_HOP_SEC,
        energy,
        rms_dbfs,
        estimated_bpm,
        grid_offset_sec,
        downbeat_confidence,
        phrase_offset_bars: best_p,
        transients,
        waveform_peaks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::generate_synthetic_sectioned_track_chunks;

    fn flatten(chunks: Vec<Vec<f32>>) -> Vec<f32> {
        chunks.into_iter().flatten().collect()
    }

    #[test]
    fn sectioned_track_energy_rises_and_falls_with_sections() {
        let sr = 44100;
        let bpm = 128.0;
        // Intro 8s (0.2, no drums), Drop 8s (1.0, drums), Breakdown 8s (0.3, no drums)
        let pcm = flatten(generate_synthetic_sectioned_track_chunks(
            sr,
            bpm,
            &[(8.0, 0.2, false), (8.0, 1.0, true), (8.0, 0.3, false)],
        ));
        let res = analyze_track_energy(&pcm, sr, 0.65);

        let mean_range = |t0: f64, t1: f64| -> f32 {
            let f0 = (t0 / res.frame_hop_sec).round() as usize;
            let f1 = ((t1 / res.frame_hop_sec).round() as usize).min(res.energy.len());
            res.energy[f0..f1].iter().sum::<f32>() / ((f1 - f0).max(1) as f32)
        };
        let intro_mean = mean_range(1.5, 6.5);
        let drop_mean = mean_range(9.5, 14.5);
        let brk_mean = mean_range(17.5, 22.5);
        assert!(
            drop_mean >= intro_mean + 0.4,
            "drop ({drop_mean}) must be >= 0.4 above intro ({intro_mean})"
        );
        assert!(
            drop_mean >= brk_mean + 0.4,
            "drop ({drop_mean}) must be >= 0.4 above breakdown ({brk_mean})"
        );
    }

    #[test]
    fn normalization_ignores_digital_silence_lead_in() {
        let sr = 44100;
        let base_pcm = flatten(generate_synthetic_sectioned_track_chunks(
            sr,
            120.0,
            &[(6.0, 0.25, false), (6.0, 1.0, true)],
        ));
        let mut with_silence = vec![0.0f32; sr as usize * 2]; // 2s digital silence lead-in
        with_silence.extend_from_slice(&base_pcm);

        let a = analyze_track_energy(&base_pcm, sr, 0.65);
        let b = analyze_track_energy(&with_silence, sr, 0.65);

        // Compare mean energy of the quiet section (2..5s in a vs 4..7s in b)
        let mean_a: f32 = a.energy[20..50].iter().sum::<f32>() / 30.0;
        let mean_b: f32 = b.energy[40..70].iter().sum::<f32>() / 30.0;
        assert!(
            (mean_a - mean_b).abs() < 0.08,
            "digital silence lead-in shifted normalization: base={mean_a}, with_silence={mean_b}"
        );
    }

    #[test]
    fn downbeat_estimate_matches_synthetic_grid_offset_and_bpm() {
        let sr = 44100;
        let bpm = 128.0;
        let lead_in_sec = 0.25;
        let mut pcm = vec![0.0f32; (lead_in_sec * sr as f64).round() as usize];
        pcm.extend(flatten(generate_synthetic_sectioned_track_chunks(
            sr,
            bpm,
            &[(16.0, 1.0, true)],
        )));
        let res = analyze_track_energy(&pcm, sr, 0.65);
        assert!(
            (res.estimated_bpm - bpm).abs() <= 1.0,
            "expected ~{bpm} BPM, got {}",
            res.estimated_bpm
        );
        let beat_period = 60.0 / (bpm as f64);
        let dist_to_grid = ((res.grid_offset_sec - lead_in_sec).rem_euclid(beat_period))
            .min((lead_in_sec - res.grid_offset_sec).rem_euclid(beat_period));
        assert!(
            dist_to_grid <= 0.030,
            "expected downbeat within 30ms of {lead_in_sec}, got {} (dist={dist_to_grid})",
            res.grid_offset_sec
        );
    }

    #[test]
    fn smoothing_is_zero_phase() {
        let mut step = vec![0.0f32; 100];
        for v in &mut step[50..] {
            *v = 1.0;
        }
        let smoothed = zero_phase_smooth(&step, 0.75, ENERGY_FRAME_HOP_SEC);
        let cross_idx = smoothed
            .iter()
            .position(|&v| v >= 0.5)
            .expect("must cross 0.5");
        assert!(
            (cross_idx as isize - 50).abs() <= 1,
            "zero-phase 50% crossing must be within 1 frame of step (50), got {cross_idx}"
        );
    }

    #[test]
    fn analysis_is_deterministic() {
        let sr = 44100;
        let pcm = flatten(generate_synthetic_sectioned_track_chunks(
            sr,
            124.0,
            &[(4.0, 0.2, false), (4.0, 1.0, true)],
        ));
        let a = analyze_track_energy(&pcm, sr, 0.65);
        let b = analyze_track_energy(&pcm, sr, 0.65);
        assert_eq!(a, b);
    }

    #[test]
    fn analyze_track_energy_with_key_matches_and_runs_fast_on_long_track() {
        let sr = 44100;
        // 60-second synthetic track at 128 BPM (2.65M samples)
        let pcm = flatten(generate_synthetic_sectioned_track_chunks(
            sr,
            128.0,
            &[(15.0, 0.25, false), (30.0, 1.0, true), (15.0, 0.3, false)],
        ));
        let t0 = std::time::Instant::now();
        let res = analyze_track_energy_with_key(&pcm, sr, 0.65, "bench_key".into());
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        eprintln!("analyze_track_energy_with_key (60s @ 44.1kHz): {elapsed_ms:.1} ms");
        assert_eq!(res.cache_key, "bench_key");
        assert!((res.estimated_bpm - 128.0).abs() <= 1.0);
        assert!(res.energy.len() >= 599);
        assert!(!res.transients.is_empty());
    }
}
