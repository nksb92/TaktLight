use std::collections::HashMap;
use std::sync::Arc;

use midir::{Ignore, MidiInput, MidiInputConnection, MidiOutput, MidiOutputConnection};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

pub const MIDI_CHANNEL_OMNI: u8 = 255;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MidiMessageKind {
    Note,
    ControlChange,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum MidiTarget {
    GrandMaster,
    Blackout,
    TapTempo,
    FlashStrobe,
    SpeedMultiplier { multiplier: f32 },
    SpeedFreeze,
    GroupDimmer { group_id: String },
    SceneTrigger { scene_id: String },
    AutoPilotToggle,
    AutoPilotLockTier,
    AutoPilotNextScene,
    AutoPilotNextColor,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MidiBindingDef {
    pub id: String,
    #[serde(default = "default_midi_channel")]
    pub channel: u8,
    pub kind: MidiMessageKind,
    pub number: u8,
    pub target: MidiTarget,
    #[serde(default = "default_true")]
    pub feedback_enabled: bool,
    #[serde(default = "default_feedback_on")]
    pub feedback_on_value: u8,
    #[serde(default)]
    pub feedback_off_value: u8,
}

fn default_midi_channel() -> u8 {
    MIDI_CHANNEL_OMNI
}

fn default_true() -> bool {
    true
}

fn default_feedback_on() -> u8 {
    127
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MidiEvent {
    NoteOn {
        channel: u8,
        note: u8,
        velocity: u8,
    },
    NoteOff {
        channel: u8,
        note: u8,
        velocity: u8,
    },
    ControlChange {
        channel: u8,
        controller: u8,
        value: u8,
    },
    ClockTick,
    ClockStart,
    ClockContinue,
    ClockStop,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum MidiAction {
    SetGrandMaster { value: f32 },
    ToggleBlackout,
    SetBlackout { active: bool },
    TriggerTap,
    SetFlashStrobe { active: bool },
    SetSpeedMultiplier { multiplier: f32 },
    ToggleSpeedFreeze,
    SetGroupDimmer { group_id: String, value: f32 },
    ToggleScene { scene_id: String },
    ToggleAutoPilot,
    ToggleAutoPilotLockTier,
    AutoPilotNextScene,
    AutoPilotNextColor,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MidiPortInfo {
    pub index: usize,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct MidiDeviceStatus {
    pub input_ports: Vec<MidiPortInfo>,
    pub output_ports: Vec<MidiPortInfo>,
    pub connected_input: Option<String>,
    pub connected_output: Option<String>,
    pub learn_active: bool,
    pub learn_target: Option<String>,
    pub last_message: Option<String>,
    pub last_error: Option<String>,
}

/// Parses raw MIDI 1.0 channel or system-realtime bytes into a structured `MidiEvent`.
pub fn parse_midi_message(bytes: &[u8]) -> Option<MidiEvent> {
    if bytes.is_empty() {
        return None;
    }
    let status = bytes[0];
    match status {
        0xF8 => return Some(MidiEvent::ClockTick),
        0xFA => return Some(MidiEvent::ClockStart),
        0xFB => return Some(MidiEvent::ClockContinue),
        0xFC => return Some(MidiEvent::ClockStop),
        _ => {}
    }
    if bytes.len() < 3 {
        return None;
    }
    let msg_type = status & 0xF0;
    let channel = status & 0x0F;
    let data1 = bytes[1] & 0x7F;
    let data2 = bytes[2] & 0x7F;
    match msg_type {
        0x80 => Some(MidiEvent::NoteOff {
            channel,
            note: data1,
            velocity: data2,
        }),
        0x90 => {
            if data2 == 0 {
                Some(MidiEvent::NoteOff {
                    channel,
                    note: data1,
                    velocity: 0,
                })
            } else {
                Some(MidiEvent::NoteOn {
                    channel,
                    note: data1,
                    velocity: data2,
                })
            }
        }
        0xB0 => Some(MidiEvent::ControlChange {
            channel,
            controller: data1,
            value: data2,
        }),
        _ => None,
    }
}

/// Encodes a 3-byte MIDI Note On or CC message for outgoing controller LED feedback.
pub fn encode_midi_feedback(channel: u8, kind: MidiMessageKind, number: u8, value: u8) -> [u8; 3] {
    let ch = if channel == MIDI_CHANNEL_OMNI {
        0
    } else {
        channel & 0x0F
    };
    let status = match kind {
        MidiMessageKind::Note => 0x90 | ch,
        MidiMessageKind::ControlChange => 0xB0 | ch,
    };
    [status, number & 0x7F, value & 0x7F]
}

/// Formats a MIDI event as a concise human-readable label (e.g. `"Ch1 Note 36"` or `"Ch1 CC 7"`).
pub fn format_midi_event_label(event: MidiEvent) -> String {
    match event {
        MidiEvent::NoteOn { channel, note, .. } | MidiEvent::NoteOff { channel, note, .. } => {
            format!("Ch{} Note {}", channel + 1, note)
        }
        MidiEvent::ControlChange {
            channel,
            controller,
            ..
        } => format!("Ch{} CC {}", channel + 1, controller),
        MidiEvent::ClockTick => "MIDI Clock".to_string(),
        MidiEvent::ClockStart => "MIDI Start".to_string(),
        MidiEvent::ClockContinue => "MIDI Continue".to_string(),
        MidiEvent::ClockStop => "MIDI Stop".to_string(),
    }
}

/// Matches a `MidiEvent` against configured bindings and produces `MidiAction`s.
pub fn match_midi_bindings(bindings: &[MidiBindingDef], event: MidiEvent) -> Vec<MidiAction> {
    let mut actions = Vec::new();
    for binding in bindings {
        match event {
            MidiEvent::NoteOn {
                channel,
                note,
                velocity,
            } => {
                if binding.kind != MidiMessageKind::Note || binding.number != note {
                    continue;
                }
                if binding.channel != MIDI_CHANNEL_OMNI && binding.channel != channel {
                    continue;
                }
                let norm = (velocity as f32) / 127.0;
                match &binding.target {
                    MidiTarget::GrandMaster => actions.push(MidiAction::SetGrandMaster { value: norm }),
                    MidiTarget::Blackout => actions.push(MidiAction::ToggleBlackout),
                    MidiTarget::TapTempo => actions.push(MidiAction::TriggerTap),
                    MidiTarget::FlashStrobe => actions.push(MidiAction::SetFlashStrobe { active: true }),
                    MidiTarget::SpeedMultiplier { multiplier } => {
                        actions.push(MidiAction::SetSpeedMultiplier {
                            multiplier: *multiplier,
                        });
                    }
                    MidiTarget::SpeedFreeze => actions.push(MidiAction::ToggleSpeedFreeze),
                    MidiTarget::GroupDimmer { group_id } => actions.push(MidiAction::SetGroupDimmer {
                        group_id: group_id.clone(),
                        value: norm,
                    }),
                    MidiTarget::SceneTrigger { scene_id } => actions.push(MidiAction::ToggleScene {
                        scene_id: scene_id.clone(),
                    }),
                    MidiTarget::AutoPilotToggle => actions.push(MidiAction::ToggleAutoPilot),
                    MidiTarget::AutoPilotLockTier => actions.push(MidiAction::ToggleAutoPilotLockTier),
                    MidiTarget::AutoPilotNextScene => actions.push(MidiAction::AutoPilotNextScene),
                    MidiTarget::AutoPilotNextColor => actions.push(MidiAction::AutoPilotNextColor),
                }
            }
            MidiEvent::NoteOff { channel, note, .. } => {
                if binding.kind != MidiMessageKind::Note || binding.number != note {
                    continue;
                }
                if binding.channel != MIDI_CHANNEL_OMNI && binding.channel != channel {
                    continue;
                }
                if matches!(binding.target, MidiTarget::FlashStrobe) {
                    actions.push(MidiAction::SetFlashStrobe { active: false });
                }
            }
            MidiEvent::ControlChange {
                channel,
                controller,
                value,
            } => {
                if binding.kind != MidiMessageKind::ControlChange || binding.number != controller {
                    continue;
                }
                if binding.channel != MIDI_CHANNEL_OMNI && binding.channel != channel {
                    continue;
                }
                let norm = (value as f32) / 127.0;
                let pressed = value >= 64;
                match &binding.target {
                    MidiTarget::GrandMaster => actions.push(MidiAction::SetGrandMaster { value: norm }),
                    MidiTarget::Blackout => actions.push(MidiAction::SetBlackout { active: pressed }),
                    MidiTarget::TapTempo => {
                        if pressed {
                            actions.push(MidiAction::TriggerTap);
                        }
                    }
                    MidiTarget::FlashStrobe => {
                        actions.push(MidiAction::SetFlashStrobe { active: pressed });
                    }
                    MidiTarget::SpeedMultiplier { multiplier } => {
                        if pressed {
                            actions.push(MidiAction::SetSpeedMultiplier {
                                multiplier: *multiplier,
                            });
                        }
                    }
                    MidiTarget::SpeedFreeze => {
                        if pressed {
                            actions.push(MidiAction::ToggleSpeedFreeze);
                        }
                    }
                    MidiTarget::GroupDimmer { group_id } => actions.push(MidiAction::SetGroupDimmer {
                        group_id: group_id.clone(),
                        value: norm,
                    }),
                    MidiTarget::SceneTrigger { scene_id } => {
                        if pressed {
                            actions.push(MidiAction::ToggleScene {
                                scene_id: scene_id.clone(),
                            });
                        }
                    }
                    MidiTarget::AutoPilotToggle => {
                        if pressed {
                            actions.push(MidiAction::ToggleAutoPilot);
                        }
                    }
                    MidiTarget::AutoPilotLockTier => {
                        if pressed {
                            actions.push(MidiAction::ToggleAutoPilotLockTier);
                        }
                    }
                    MidiTarget::AutoPilotNextScene => {
                        if pressed {
                            actions.push(MidiAction::AutoPilotNextScene);
                        }
                    }
                    MidiTarget::AutoPilotNextColor => {
                        if pressed {
                            actions.push(MidiAction::AutoPilotNextColor);
                        }
                    }
                }
            }
            MidiEvent::ClockTick
            | MidiEvent::ClockStart
            | MidiEvent::ClockContinue
            | MidiEvent::ClockStop => {}
        }
    }
    actions
}

#[derive(Debug, Clone, Default)]
pub struct MidiFeedbackSnapshot {
    pub active_scene_ids: Vec<String>,
    pub blackout: bool,
    pub flash_strobe: bool,
    pub speed_frozen: bool,
    pub speed_multiplier: f32,
    pub grand_master: f32,
    pub group_dimmers: HashMap<String, f32>,
    pub autopilot_enabled: bool,
    pub autopilot_tier_locked: bool,
}

/// Computes outgoing MIDI LED / motorized fader feedback frames for all feedback-enabled bindings.
pub fn compute_midi_feedback_messages(
    bindings: &[MidiBindingDef],
    snapshot: &MidiFeedbackSnapshot,
) -> Vec<[u8; 3]> {
    let mut out = Vec::new();
    for binding in bindings {
        if !binding.feedback_enabled {
            continue;
        }
        let val = match &binding.target {
            MidiTarget::SceneTrigger { scene_id } => {
                if snapshot.active_scene_ids.iter().any(|id| id == scene_id) {
                    binding.feedback_on_value
                } else {
                    binding.feedback_off_value
                }
            }
            MidiTarget::Blackout => {
                if snapshot.blackout {
                    binding.feedback_on_value
                } else {
                    binding.feedback_off_value
                }
            }
            MidiTarget::FlashStrobe => {
                if snapshot.flash_strobe {
                    binding.feedback_on_value
                } else {
                    binding.feedback_off_value
                }
            }
            MidiTarget::SpeedFreeze => {
                if snapshot.speed_frozen {
                    binding.feedback_on_value
                } else {
                    binding.feedback_off_value
                }
            }
            MidiTarget::SpeedMultiplier { multiplier } => {
                if !snapshot.speed_frozen && (snapshot.speed_multiplier - *multiplier).abs() < 0.01 {
                    binding.feedback_on_value
                } else {
                    binding.feedback_off_value
                }
            }
            MidiTarget::GrandMaster => {
                (snapshot.grand_master.clamp(0.0, 1.0) * 127.0).round() as u8
            }
            MidiTarget::GroupDimmer { group_id } => {
                let level = snapshot.group_dimmers.get(group_id).copied().unwrap_or(1.0);
                (level.clamp(0.0, 1.0) * 127.0).round() as u8
            }
            MidiTarget::TapTempo
            | MidiTarget::AutoPilotNextScene
            | MidiTarget::AutoPilotNextColor => binding.feedback_off_value,
            MidiTarget::AutoPilotToggle => {
                if snapshot.autopilot_enabled {
                    binding.feedback_on_value
                } else {
                    binding.feedback_off_value
                }
            }
            MidiTarget::AutoPilotLockTier => {
                if snapshot.autopilot_tier_locked {
                    binding.feedback_on_value
                } else {
                    binding.feedback_off_value
                }
            }
        };
        out.push(encode_midi_feedback(
            binding.channel,
            binding.kind,
            binding.number,
            val,
        ));
    }
    out
}

/// Enumerates MIDI input and output ports available on the host OS.
pub fn list_midi_ports() -> (Vec<MidiPortInfo>, Vec<MidiPortInfo>) {
    let inputs = MidiInput::new("TaktLight-Enum-In")
        .ok()
        .map(|midi_in| {
            midi_in
                .ports()
                .iter()
                .enumerate()
                .filter_map(|(index, port)| {
                    midi_in
                        .port_name(port)
                        .ok()
                        .map(|name| MidiPortInfo { index, name })
                })
                .collect()
        })
        .unwrap_or_default();

    let outputs = MidiOutput::new("TaktLight-Enum-Out")
        .ok()
        .map(|midi_out| {
            midi_out
                .ports()
                .iter()
                .enumerate()
                .filter_map(|(index, port)| {
                    midi_out
                        .port_name(port)
                        .ok()
                        .map(|name| MidiPortInfo { index, name })
                })
                .collect()
        })
        .unwrap_or_default();

    (inputs, outputs)
}

pub type MidiEventCallback = Arc<dyn Fn(MidiEvent) + Send + Sync>;

pub struct MidiDeviceManager {
    input_conn: Option<MidiInputConnection<()>>,
    output_conn: Option<MidiOutputConnection>,
    connected_input: Option<String>,
    connected_output: Option<String>,
    last_error: Option<String>,
    last_feedback_cache: Mutex<HashMap<(u8, MidiMessageKind, u8), u8>>,
}

impl Default for MidiDeviceManager {
    fn default() -> Self {
        Self::new()
    }
}

impl MidiDeviceManager {
    pub fn new() -> Self {
        Self {
            input_conn: None,
            output_conn: None,
            connected_input: None,
            connected_output: None,
            last_error: None,
            last_feedback_cache: Mutex::new(HashMap::new()),
        }
    }

    pub fn connected_input(&self) -> Option<&str> {
        self.connected_input.as_deref()
    }

    pub fn connected_output(&self) -> Option<&str> {
        self.connected_output.as_deref()
    }

    pub fn last_error(&self) -> Option<&str> {
        self.last_error.as_deref()
    }

    pub fn disconnect_input(&mut self) {
        self.input_conn = None;
        self.connected_input = None;
    }

    pub fn disconnect_output(&mut self) {
        self.output_conn = None;
        self.connected_output = None;
        self.last_feedback_cache.lock().clear();
    }

    pub fn connect_input(
        &mut self,
        port_name: &str,
        callback: MidiEventCallback,
    ) -> Result<String, String> {
        self.disconnect_input();
        let mut midi_in = MidiInput::new("TaktLight-In").map_err(|e| {
            let msg = format!("MIDI input init failed: {e}");
            self.last_error = Some(msg.clone());
            msg
        })?;
        // Do NOT ignore timing clock messages so MIDI Clock sync works on the same port.
        midi_in.ignore(Ignore::Sysex | Ignore::ActiveSense);

        let ports = midi_in.ports();
        let matched = ports.into_iter().find_map(|port| {
            let name = midi_in.port_name(&port).ok()?;
            if name == port_name {
                Some((port, name))
            } else {
                None
            }
        });

        let Some((port, resolved_name)) = matched else {
            let msg = format!("MIDI input port '{port_name}' not found");
            self.last_error = Some(msg.clone());
            return Err(msg);
        };

        let conn = midi_in
            .connect(
                &port,
                "taktlight-midi-in",
                move |_stamp, message, _| {
                    if let Some(ev) = parse_midi_message(message) {
                        callback(ev);
                    }
                },
                (),
            )
            .map_err(|e| {
                let msg = format!("Failed to open MIDI input '{resolved_name}': {e}");
                self.last_error = Some(msg.clone());
                msg
            })?;

        self.input_conn = Some(conn);
        self.connected_input = Some(resolved_name.clone());
        self.last_error = None;
        Ok(resolved_name)
    }

    pub fn connect_output(&mut self, port_name: &str) -> Result<String, String> {
        self.disconnect_output();
        let midi_out = MidiOutput::new("TaktLight-Out").map_err(|e| {
            let msg = format!("MIDI output init failed: {e}");
            self.last_error = Some(msg.clone());
            msg
        })?;

        let ports = midi_out.ports();
        let matched = ports.into_iter().find_map(|port| {
            let name = midi_out.port_name(&port).ok()?;
            if name == port_name {
                Some((port, name))
            } else {
                None
            }
        });

        let Some((port, resolved_name)) = matched else {
            let msg = format!("MIDI output port '{port_name}' not found");
            self.last_error = Some(msg.clone());
            return Err(msg);
        };

        let conn = midi_out
            .connect(&port, "taktlight-midi-out")
            .map_err(|e| {
                let msg = format!("Failed to open MIDI output '{resolved_name}': {e}");
                self.last_error = Some(msg.clone());
                msg
            })?;

        self.output_conn = Some(conn);
        self.connected_output = Some(resolved_name.clone());
        self.last_error = None;
        self.last_feedback_cache.lock().clear();
        Ok(resolved_name)
    }

    /// Sends changed LED/fader feedback frames to the connected MIDI output port.
    pub fn send_feedback(&mut self, bindings: &[MidiBindingDef], snapshot: &MidiFeedbackSnapshot) {
        let Some(ref mut conn) = self.output_conn else {
            return;
        };
        let frames = compute_midi_feedback_messages(bindings, snapshot);
        let mut cache = self.last_feedback_cache.lock();
        for frame in frames {
            let kind = if (frame[0] & 0xF0) == 0xB0 {
                MidiMessageKind::ControlChange
            } else {
                MidiMessageKind::Note
            };
            let ch = frame[0] & 0x0F;
            let key = (ch, kind, frame[1]);
            if cache.get(&key).copied() == Some(frame[2]) {
                continue;
            }
            if conn.send(&frame).is_ok() {
                cache.insert(key, frame[2]);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_note_cc_and_realtime_clock_messages() {
        assert_eq!(
            parse_midi_message(&[0x90, 36, 127]),
            Some(MidiEvent::NoteOn {
                channel: 0,
                note: 36,
                velocity: 127
            })
        );
        // Note On with velocity 0 is treated as Note Off per MIDI 1.0 spec
        assert_eq!(
            parse_midi_message(&[0x92, 48, 0]),
            Some(MidiEvent::NoteOff {
                channel: 2,
                note: 48,
                velocity: 0
            })
        );
        assert_eq!(
            parse_midi_message(&[0xB1, 7, 64]),
            Some(MidiEvent::ControlChange {
                channel: 1,
                controller: 7,
                value: 64
            })
        );
        assert_eq!(parse_midi_message(&[0xF8]), Some(MidiEvent::ClockTick));
        assert_eq!(parse_midi_message(&[0xFA]), Some(MidiEvent::ClockStart));
        assert_eq!(parse_midi_message(&[0xFB]), Some(MidiEvent::ClockContinue));
        assert_eq!(parse_midi_message(&[0xFC]), Some(MidiEvent::ClockStop));
        assert_eq!(parse_midi_message(&[]), None);
    }

    #[test]
    fn matches_bindings_for_gm_group_scene_flash_and_speed() {
        let bindings = vec![
            MidiBindingDef {
                id: "b1".into(),
                channel: 0,
                kind: MidiMessageKind::ControlChange,
                number: 7,
                target: MidiTarget::GrandMaster,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
            },
            MidiBindingDef {
                id: "b2".into(),
                channel: MIDI_CHANNEL_OMNI,
                kind: MidiMessageKind::Note,
                number: 36,
                target: MidiTarget::SceneTrigger {
                    scene_id: "sc_1".into(),
                },
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
            },
            MidiBindingDef {
                id: "b3".into(),
                channel: MIDI_CHANNEL_OMNI,
                kind: MidiMessageKind::Note,
                number: 40,
                target: MidiTarget::FlashStrobe,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
            },
            MidiBindingDef {
                id: "b4".into(),
                channel: 1,
                kind: MidiMessageKind::ControlChange,
                number: 10,
                target: MidiTarget::GroupDimmer {
                    group_id: "grp_a".into(),
                },
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
            },
        ];

        let gm_actions = match_midi_bindings(
            &bindings,
            MidiEvent::ControlChange {
                channel: 0,
                controller: 7,
                value: 127,
            },
        );
        assert_eq!(gm_actions, vec![MidiAction::SetGrandMaster { value: 1.0 }]);

        // Wrong channel should not match channel-specific binding
        assert!(match_midi_bindings(
            &bindings,
            MidiEvent::ControlChange {
                channel: 3,
                controller: 7,
                value: 100,
            }
        )
        .is_empty());

        // Omni note matches any channel
        let sc_actions = match_midi_bindings(
            &bindings,
            MidiEvent::NoteOn {
                channel: 5,
                note: 36,
                velocity: 100,
            },
        );
        assert_eq!(
            sc_actions,
            vec![MidiAction::ToggleScene {
                scene_id: "sc_1".into()
            }]
        );

        // Flash momentary on/off
        assert_eq!(
            match_midi_bindings(
                &bindings,
                MidiEvent::NoteOn {
                    channel: 0,
                    note: 40,
                    velocity: 127,
                }
            ),
            vec![MidiAction::SetFlashStrobe { active: true }]
        );
        assert_eq!(
            match_midi_bindings(
                &bindings,
                MidiEvent::NoteOff {
                    channel: 0,
                    note: 40,
                    velocity: 0,
                }
            ),
            vec![MidiAction::SetFlashStrobe { active: false }]
        );
    }

    #[test]
    fn computes_led_feedback_frames_accurately() {
        let bindings = vec![
            MidiBindingDef {
                id: "b_scene".into(),
                channel: 0,
                kind: MidiMessageKind::Note,
                number: 36,
                target: MidiTarget::SceneTrigger {
                    scene_id: "sc_1".into(),
                },
                feedback_enabled: true,
                feedback_on_value: 64,
                feedback_off_value: 5,
            },
            MidiBindingDef {
                id: "b_bo".into(),
                channel: 1,
                kind: MidiMessageKind::Note,
                number: 48,
                target: MidiTarget::Blackout,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
            },
        ];
        let snap = MidiFeedbackSnapshot {
            active_scene_ids: vec!["sc_1".into()],
            blackout: false,
            ..Default::default()
        };
        let frames = compute_midi_feedback_messages(&bindings, &snap);
        assert_eq!(frames, vec![[0x90, 36, 64], [0x91, 48, 0]]);
    }
}
