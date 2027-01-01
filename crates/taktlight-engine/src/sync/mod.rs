pub mod link;
pub mod osc;

use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

use crate::protocol::artnet::ArtTimeCodePacket;

pub const MIDI_CLOCK_PPQN: u64 = 24;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ExternalSyncSource {
    #[default]
    Internal,
    MidiClock,
    ArtTimeCode,
    AbletonLink,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExternalSyncStatus {
    pub source: ExternalSyncSource,
    pub locked: bool,
    pub external_bpm: Option<f32>,
    pub link_peers: usize,
    pub link_quantum: f64,
    pub midi_clock_running: bool,
    pub timecode_smpte: Option<String>,
    pub timecode_sec: Option<f64>,
    pub last_error: Option<String>,
}

impl Default for ExternalSyncStatus {
    fn default() -> Self {
        Self {
            source: ExternalSyncSource::Internal,
            locked: false,
            external_bpm: None,
            link_peers: 0,
            link_quantum: 4.0,
            midi_clock_running: false,
            timecode_smpte: None,
            timecode_sec: None,
            last_error: None,
        }
    }
}

/// Tracks MIDI System Real-Time Clock (24 PPQN) messages to derive smoothed BPM and beat phase.
#[derive(Debug, Clone, Default)]
pub struct MidiClockTracker {
    pulse_times_sec: VecDeque<f64>,
    pulse_count: u64,
    pub running: bool,
    pub estimated_bpm: Option<f32>,
    pub last_pulse_sec: Option<f64>,
}

impl MidiClockTracker {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn on_start(&mut self) {
        self.running = true;
        self.pulse_count = 0;
        self.pulse_times_sec.clear();
    }

    pub fn on_continue(&mut self) {
        self.running = true;
    }

    pub fn on_stop(&mut self) {
        self.running = false;
    }

    /// Records an incoming `0xF8` MIDI Clock pulse.
    /// Returns `Some((bpm, beat_phase))` once at least 1 full beat (24 pulses) has been observed.
    pub fn on_clock_tick(&mut self, t_sec: f64) -> Option<(f32, f64)> {
        if let Some(prev) = self.last_pulse_sec {
            if (t_sec - prev) > 1.0 || t_sec < prev {
                self.pulse_times_sec.clear();
            }
        }
        self.last_pulse_sec = Some(t_sec);
        self.pulse_times_sec.push_back(t_sec);
        while self.pulse_times_sec.len() > (MIDI_CLOCK_PPQN as usize + 1) {
            self.pulse_times_sec.pop_front();
        }
        let phase = ((self.pulse_count % MIDI_CLOCK_PPQN) as f64) / (MIDI_CLOCK_PPQN as f64);
        self.pulse_count = self.pulse_count.wrapping_add(1);

        if self.pulse_times_sec.len() >= 13 {
            let first = *self.pulse_times_sec.front()?;
            let last = *self.pulse_times_sec.back()?;
            let span = last - first;
            let intervals = (self.pulse_times_sec.len() - 1) as f64;
            if span > 1e-4 {
                let pulses_per_sec = intervals / span;
                let bpm = ((pulses_per_sec * 60.0) / (MIDI_CLOCK_PPQN as f64)) as f32;
                let clamped = bpm.clamp(20.0, 300.0);
                self.estimated_bpm = Some(clamped);
                return Some((clamped, phase));
            }
        }
        None
    }

    pub fn is_locked(&self, now_sec: f64) -> bool {
        self.last_pulse_sec
            .map(|t| (now_sec - t) <= 0.5)
            .unwrap_or(false)
            && self.estimated_bpm.is_some()
    }
}

/// Tracks incoming Art-Net Timecode (`ArtTimeCode`) packets for external playhead locking.
#[derive(Debug, Clone, Default)]
pub struct ArtTimeCodeTracker {
    pub last_packet: Option<ArtTimeCodePacket>,
    pub last_received_sec: Option<f64>,
}

impl ArtTimeCodeTracker {
    pub fn record(&mut self, pkt: ArtTimeCodePacket, now_sec: f64) {
        self.last_packet = Some(pkt);
        self.last_received_sec = Some(now_sec);
    }

    pub fn is_locked(&self, now_sec: f64) -> bool {
        self.last_received_sec
            .map(|t| (now_sec - t) <= 1.0)
            .unwrap_or(false)
    }

    pub fn current_seconds(&self, now_sec: f64) -> Option<f64> {
        let pkt = self.last_packet?;
        let rx_t = self.last_received_sec?;
        let elapsed = (now_sec - rx_t).clamp(0.0, 0.25);
        Some(pkt.to_seconds() + elapsed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::artnet::ArtTimeCodeType;

    #[test]
    fn midi_clock_tracker_locks_120_bpm_from_24_ppqn_pulses() {
        let mut tracker = MidiClockTracker::new();
        tracker.on_start();
        // 120 BPM = 2 beats/sec = 48 pulses/sec -> dt = 1/48 s
        let dt = 1.0 / 48.0;
        let mut result = None;
        for i in 0..30 {
            result = tracker.on_clock_tick((i as f64) * dt);
        }
        let (bpm, _phase) = result.expect("locked bpm");
        assert!((bpm - 120.0).abs() < 0.5, "expected ~120 BPM, got {bpm}");
        assert!(tracker.is_locked(30.0 * dt));
        assert!(!tracker.is_locked(30.0 * dt + 2.0));
    }

    #[test]
    fn arttimecode_tracker_converts_and_expires_lock() {
        let mut tc = ArtTimeCodeTracker::default();
        tc.record(
            ArtTimeCodePacket {
                stream_id: 0,
                frames: 15,
                seconds: 10,
                minutes: 1,
                hours: 0,
                tc_type: ArtTimeCodeType::Smpte30,
            },
            5.0,
        );
        assert!(tc.is_locked(5.2));
        let sec = tc.current_seconds(5.1).unwrap();
        assert!((sec - 70.6).abs() < 1e-4);
        assert!(!tc.is_locked(7.0));
    }
}
