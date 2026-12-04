use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::energy::{BASE_COMPOSITE_WEIGHTS, MAX_ONSETS_PER_SEC};
use super::live::LiveAudioAnalyzer;
use super::{
    analyze_streaming_chunks, TransientBand, TransientMarker, WaveformPeak, STREAM_CHUNK_FRAMES,
};

pub const ENERGY_FRAME_HOP_SEC: f64 = 0.1;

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
    for &s in mono_pcm {
        hasher.update(s.to_le_bytes());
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
    let duration_sec = (mono_pcm.len() as f64) / (sr as f64);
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

    // 1. Transients, BPM, peaks
    let streaming = analyze_streaming_chunks(
        sr,
        1,
        cache_key.clone(),
        sensitivity,
        mono_pcm.chunks(STREAM_CHUNK_FRAMES).map(|c| c.to_vec()),
    );
    let estimated_bpm = streaming.estimated_bpm.clamp(60.0, 230.0);

    // 2. Band features via LiveAudioAnalyzer (1024-sample blocks, zero per-block allocs)
    let mut analyzer = LiveAudioAnalyzer::new(sr);
    let group_delay = analyzer.dsp_group_delay_sec();

    let mut rms_sum = vec![0.0f64; num_frames];
    let mut bass_sum = vec![0.0f64; num_frames];
    let mut mid_sum = vec![0.0f64; num_frames];
    let mut high_sum = vec![0.0f64; num_frames];
    let mut block_count = vec![0u32; num_frames];

    const BLOCK_LEN: usize = 1024;
    let mut block_end_idx = 0usize;
    for block in mono_pcm.chunks(BLOCK_LEN) {
        block_end_idx += block.len();
        let t_block_end_sec = (block_end_idx as f64) / (sr as f64);
        let m = analyzer.process_samples_ex(block, 1.0, false, sensitivity, 0.35, t_block_end_sec);
        let t_shifted = (t_block_end_sec - group_delay).max(0.0);
        let f_idx = ((t_shifted / ENERGY_FRAME_HOP_SEC).floor() as usize).min(num_frames - 1);
        rms_sum[f_idx] += m.rms_level as f64;
        bass_sum[f_idx] += m.bass_energy as f64;
        mid_sum[f_idx] += m.mid_energy as f64;
        high_sum[f_idx] += m.high_energy as f64;
        block_count[f_idx] += 1;
    }

    // 3. Frame binning + onset density
    let mut onset_counts = vec![0u32; num_frames];
    for tr in &streaming.transients {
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
    let kicks: Vec<&TransientMarker> = streaming
        .transients
        .iter()
        .filter(|t| t.band == TransientBand::Kick)
        .collect();

    let (grid_offset_sec, downbeat_confidence) = if let Some(first_kick) = kicks.first() {
        let anchor = first_kick.time_sec;
        let max_beats = ((duration_sec - anchor).max(0.0) / beat_period).ceil() as usize + 1;
        let mut scores = [0.0f64; 4];
        for k in 0..4usize {
            let mut score = 0.0f64;
            for beat_idx in 0..max_beats {
                if beat_idx % 4 != k {
                    continue;
                }
                let t_beat = anchor + (beat_idx as f64) * beat_period;
                if t_beat > duration_sec {
                    break;
                }
                // Sum kick strengths within 70 ms
                for kick in &kicks {
                    if (kick.time_sec - t_beat).abs() <= 0.070 {
                        score += kick.strength as f64;
                    }
                }
                // Plus 0.5 * positive energy rise at those beats
                let f_idx = ((t_beat / ENERGY_FRAME_HOP_SEC).floor() as usize).min(num_frames - 1);
                if f_idx > 0 {
                    let rise = (energy[f_idx] - energy[f_idx - 1]).max(0.0) as f64;
                    score += 0.5 * rise;
                }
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
        (streaming.grid_offset_sec.max(0.0), 0.0)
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
        transients: streaming.transients,
        waveform_peaks: streaming.waveform_peaks,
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
}
