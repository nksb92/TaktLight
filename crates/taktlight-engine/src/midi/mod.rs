use std::collections::HashMap;
use std::sync::Arc;

use midir::{Ignore, MidiInput, MidiInputConnection, MidiOutput, MidiOutputConnection};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

pub const MIDI_CHANNEL_OMNI: u8 = 255;
pub const MAX_MIDI_BANKS: u8 = 8;
pub const DEFAULT_PICKUP_TOLERANCE: f32 = 0.035;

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
    SpeedMultiplier {
        multiplier: f32,
    },
    SpeedFreeze,
    GroupDimmer {
        group_id: String,
    },
    SceneTrigger {
        scene_id: String,
    },
    #[serde(rename = "autopilot_toggle", alias = "auto_pilot_toggle")]
    AutoPilotToggle,
    #[serde(rename = "autopilot_lock_tier", alias = "auto_pilot_lock_tier")]
    AutoPilotLockTier,
    #[serde(rename = "autopilot_next_scene", alias = "auto_pilot_next_scene")]
    AutoPilotNextScene,
    #[serde(rename = "autopilot_next_color", alias = "auto_pilot_next_color")]
    AutoPilotNextColor,
    MidiBankPrev,
    MidiBankNext,
    MidiBankSelect {
        bank: u8,
    },
    HazerArm {
        lane_id: String,
    },
    HazerBurst {
        lane_id: String,
    },
    HazerLevel {
        lane_id: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MidiBindingDef {
    pub id: String,
    #[serde(default = "default_midi_channel")]
    pub channel: u8,
    pub kind: MidiMessageKind,
    pub number: u8,
    pub target: MidiTarget,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bank: Option<u8>,
    #[serde(default = "default_true")]
    pub feedback_enabled: bool,
    #[serde(default = "default_feedback_on")]
    pub feedback_on_value: u8,
    #[serde(default)]
    pub feedback_off_value: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feedback_idle_value: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feedback_channel: Option<u8>,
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
    ReleaseMomentaryScene { scene_id: String },
    ToggleAutoPilot,
    ToggleAutoPilotLockTier,
    AutoPilotNextScene,
    AutoPilotNextColor,
    MidiBankPrev,
    MidiBankNext,
    MidiBankSelect { bank: u8 },
    ToggleHazerArm { lane_id: String },
    TriggerHazerBurst { lane_id: String },
    SetHazerLevel { lane_id: String, value: f32 },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MidiPickupHint {
    pub target_key: String,
    pub physical_value: f32,
    pub target_value: f32,
    pub direction: i8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MidiPortInfo {
    pub index: usize,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MidiDeviceStatus {
    pub input_ports: Vec<MidiPortInfo>,
    pub output_ports: Vec<MidiPortInfo>,
    pub connected_input: Option<String>,
    pub connected_output: Option<String>,
    pub learn_active: bool,
    pub learn_target: Option<String>,
    pub last_message: Option<String>,
    pub last_error: Option<String>,
    #[serde(default)]
    pub active_bank: u8,
    #[serde(default = "default_true")]
    pub soft_takeover_enabled: bool,
    #[serde(default)]
    pub pending_pickups: Vec<MidiPickupHint>,
}

impl Default for MidiDeviceStatus {
    fn default() -> Self {
        Self {
            input_ports: Vec::new(),
            output_ports: Vec::new(),
            connected_input: None,
            connected_output: None,
            learn_active: false,
            learn_target: None,
            last_message: None,
            last_error: None,
            active_bank: 0,
            soft_takeover_enabled: true,
            pending_pickups: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MidiControllerPresetId {
    AkaiApcMiniMk1,
    AkaiApcMiniMk2,
    NovationLaunchpad,
    BehringerXtouchMini,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MidiControllerPresetInfo {
    pub id: MidiControllerPresetId,
    pub name: String,
    pub summary: String,
    pub banks: u8,
}

pub fn list_midi_controller_presets() -> Vec<MidiControllerPresetInfo> {
    vec![
        MidiControllerPresetInfo {
            id: MidiControllerPresetId::AkaiApcMiniMk1,
            name: "Akai APC Mini (mk1)".to_string(),
            summary: "8x8 tri-color scene pads (2 banks, green idle / red active), 8 group faders (CC 48-55), GM fader (CC 56), track & scene launch buttons".to_string(),
            banks: 2,
        },
        MidiControllerPresetInfo {
            id: MidiControllerPresetId::AkaiApcMiniMk2,
            name: "Akai APC Mini mk2".to_string(),
            summary: "8x8 RGB scene pads (2 banks, 0x96 100% brightness LEDs), 8 group faders (CC 48-55), GM fader (CC 56), transport & Auto-Pilot row".to_string(),
            banks: 2,
        },
        MidiControllerPresetInfo {
            id: MidiControllerPresetId::NovationLaunchpad,
            name: "Novation Launchpad".to_string(),
            summary: "8x8 Programmer-Mode scene pads across 2 banks, top CC row (104-111) for Bank Prev/Next, Tap, Blackout, Flash & Auto-Pilot".to_string(),
            banks: 2,
        },
        MidiControllerPresetInfo {
            id: MidiControllerPresetId::BehringerXtouchMini,
            name: "Behringer X-Touch Mini".to_string(),
            summary: "8 rotary encoders (CC 1-8) for group dimmers, main fader (CC 9) for GM, 16 buttons for scenes & live transport".to_string(),
            banks: 2,
        },
    ]
}

/// Generates a ready-to-use `Vec<MidiBindingDef>` for a standard hardware controller
/// wired to the current show's scenes, groups, and optional hazer lanes.
pub fn build_midi_controller_preset(
    preset: MidiControllerPresetId,
    scene_ids: &[String],
    group_ids: &[String],
    hazer_lane_ids: &[String],
) -> Vec<MidiBindingDef> {
    let mut out = Vec::new();
    let mut next_idx = 1usize;
    let mut push_ex = |channel: u8,
                       kind: MidiMessageKind,
                       number: u8,
                       target: MidiTarget,
                       bank: Option<u8>,
                       on_val: u8,
                       idle_val: Option<u8>,
                       feedback_channel: Option<u8>| {
        let id = format!(
            "preset_{}_{}",
            format!("{preset:?}").to_lowercase(),
            next_idx
        );
        next_idx += 1;
        out.push(MidiBindingDef {
            id,
            channel,
            kind,
            number,
            target,
            bank,
            feedback_enabled: true,
            feedback_on_value: on_val,
            feedback_off_value: 0,
            feedback_idle_value: idle_val,
            feedback_channel,
        });
    };

    match preset {
        MidiControllerPresetId::AkaiApcMiniMk1 => {
            // Global Master fader (CC 56)
            push_ex(
                0,
                MidiMessageKind::ControlChange,
                56,
                MidiTarget::GrandMaster,
                None,
                127,
                None,
                None,
            );
            // Group dimmer faders CC 48..55 across Bank 0 and Bank 1
            for (idx, gid) in group_ids.iter().take(16).enumerate() {
                let bank = (idx / 8) as u8;
                let cc = 48 + (idx % 8) as u8;
                push_ex(
                    0,
                    MidiMessageKind::ControlChange,
                    cc,
                    MidiTarget::GroupDimmer {
                        group_id: gid.clone(),
                    },
                    Some(bank),
                    127,
                    None,
                    None,
                );
            }
            if let Some(first_hazer) = hazer_lane_ids.first() {
                if group_ids.len() < 8 {
                    push_ex(
                        0,
                        MidiMessageKind::ControlChange,
                        55,
                        MidiTarget::HazerLevel {
                            lane_id: first_hazer.clone(),
                        },
                        None,
                        127,
                        None,
                        None,
                    );
                }
                push_ex(
                    0,
                    MidiMessageKind::Note,
                    88,
                    MidiTarget::HazerArm {
                        lane_id: first_hazer.clone(),
                    },
                    None,
                    1,
                    None,
                    None,
                );
                push_ex(
                    0,
                    MidiMessageKind::Note,
                    89,
                    MidiTarget::HazerBurst {
                        lane_id: first_hazer.clone(),
                    },
                    None,
                    1,
                    None,
                    None,
                );
            }
            // 64-pad tri-color matrix Notes 0..63 (Ch 0 / 0x90: 1=Green Idle, 3=Red Active, 0=Off)
            for (idx, sid) in scene_ids.iter().take(128).enumerate() {
                let bank = (idx / 64) as u8;
                let note = (idx % 64) as u8;
                push_ex(
                    0,
                    MidiMessageKind::Note,
                    note,
                    MidiTarget::SceneTrigger {
                        scene_id: sid.clone(),
                    },
                    Some(bank),
                    3,       // APC Mini mk1 solid Red (active)
                    Some(1), // APC Mini mk1 solid Green (mapped idle)
                    None,
                );
            }
            // Bottom track buttons on APC Mini mk1 (Notes 64..71)
            push_ex(
                0,
                MidiMessageKind::Note,
                64,
                MidiTarget::MidiBankPrev,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                65,
                MidiTarget::MidiBankNext,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                66,
                MidiTarget::TapTempo,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                67,
                MidiTarget::FlashStrobe,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                68,
                MidiTarget::SpeedFreeze,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                69,
                MidiTarget::AutoPilotToggle,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                70,
                MidiTarget::AutoPilotNextScene,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                71,
                MidiTarget::Blackout,
                None,
                2,
                None,
                None,
            );
            // Side scene launch buttons on APC Mini mk1 (Notes 82..86)
            push_ex(
                0,
                MidiMessageKind::Note,
                82,
                MidiTarget::SpeedMultiplier { multiplier: 0.5 },
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                83,
                MidiTarget::SpeedMultiplier { multiplier: 1.0 },
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                84,
                MidiTarget::SpeedMultiplier { multiplier: 2.0 },
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                85,
                MidiTarget::AutoPilotNextColor,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                86,
                MidiTarget::AutoPilotLockTier,
                None,
                1,
                None,
                None,
            );
        }
        MidiControllerPresetId::AkaiApcMiniMk2 => {
            // Global Master fader (CC 56)
            push_ex(
                0,
                MidiMessageKind::ControlChange,
                56,
                MidiTarget::GrandMaster,
                None,
                127,
                None,
                None,
            );
            // Group dimmer faders CC 48..55 across Bank 0 (first 8 groups) and Bank 1 (next 8 groups)
            for (idx, gid) in group_ids.iter().take(16).enumerate() {
                let bank = (idx / 8) as u8;
                let cc = 48 + (idx % 8) as u8;
                push_ex(
                    0,
                    MidiMessageKind::ControlChange,
                    cc,
                    MidiTarget::GroupDimmer {
                        group_id: gid.clone(),
                    },
                    Some(bank),
                    127,
                    None,
                    None,
                );
            }
            // Optional first hazer lane on fader 8 (CC 55) if <= 7 groups in bank 0
            if let Some(first_hazer) = hazer_lane_ids.first() {
                if group_ids.len() < 8 {
                    push_ex(
                        0,
                        MidiMessageKind::ControlChange,
                        55,
                        MidiTarget::HazerLevel {
                            lane_id: first_hazer.clone(),
                        },
                        None,
                        127,
                        None,
                        None,
                    );
                }
                push_ex(
                    0,
                    MidiMessageKind::Note,
                    118,
                    MidiTarget::HazerArm {
                        lane_id: first_hazer.clone(),
                    },
                    None,
                    1,
                    None,
                    None,
                );
                push_ex(
                    0,
                    MidiMessageKind::Note,
                    119,
                    MidiTarget::HazerBurst {
                        lane_id: first_hazer.clone(),
                    },
                    None,
                    1,
                    None,
                    None,
                );
            }
            // 64-pad RGB matrix Notes 0..63 across 2 banks (input Ch 0, LED output Ch 6 / 0x96 = 100% brightness)
            for (idx, sid) in scene_ids.iter().take(128).enumerate() {
                let bank = (idx / 64) as u8;
                let note = (idx % 64) as u8;
                push_ex(
                    0,
                    MidiMessageKind::Note,
                    note,
                    MidiTarget::SceneTrigger {
                        scene_id: sid.clone(),
                    },
                    Some(bank),
                    5,       // APC Mini mk2 bright Red/Ember active LED
                    Some(1), // APC Mini mk2 subtle standby/idle LED
                    Some(6), // Status 0x96 = 100% full brightness on APC Mini mk2
                );
            }
            // Bottom track buttons (Notes 100..107): Bank Prev/Next + Transport & Auto-Pilot
            push_ex(
                0,
                MidiMessageKind::Note,
                100,
                MidiTarget::MidiBankPrev,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                101,
                MidiTarget::MidiBankNext,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                102,
                MidiTarget::TapTempo,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                103,
                MidiTarget::FlashStrobe,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                104,
                MidiTarget::SpeedFreeze,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                105,
                MidiTarget::AutoPilotToggle,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                106,
                MidiTarget::AutoPilotNextScene,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                107,
                MidiTarget::Blackout,
                None,
                2,
                None,
                None,
            );
            // Side scene launch buttons (Notes 112..116): Speed presets + Next Color
            push_ex(
                0,
                MidiMessageKind::Note,
                112,
                MidiTarget::SpeedMultiplier { multiplier: 0.5 },
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                113,
                MidiTarget::SpeedMultiplier { multiplier: 1.0 },
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                114,
                MidiTarget::SpeedMultiplier { multiplier: 2.0 },
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                115,
                MidiTarget::AutoPilotNextColor,
                None,
                1,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::Note,
                116,
                MidiTarget::AutoPilotLockTier,
                None,
                1,
                None,
                None,
            );
        }
        MidiControllerPresetId::NovationLaunchpad => {
            // 8x8 Launchpad programmer-mode note grid (rows 11..18, 21..28, ..., 81..88)
            let mut pad_notes = Vec::with_capacity(64);
            for row in (1u8..=8).rev() {
                for col in 1u8..=8 {
                    pad_notes.push(row * 10 + col);
                }
            }
            for (idx, sid) in scene_ids.iter().take(128).enumerate() {
                let bank = (idx / 64) as u8;
                let note = pad_notes[idx % 64];
                push_ex(
                    0,
                    MidiMessageKind::Note,
                    note,
                    MidiTarget::SceneTrigger {
                        scene_id: sid.clone(),
                    },
                    Some(bank),
                    9,       // Launchpad bright orange/ember LED
                    Some(1), // Launchpad dim standby LED
                    None,
                );
            }
            // Top control row (CC 104..111)
            push_ex(
                0,
                MidiMessageKind::ControlChange,
                104,
                MidiTarget::MidiBankPrev,
                None,
                127,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::ControlChange,
                105,
                MidiTarget::MidiBankNext,
                None,
                127,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::ControlChange,
                106,
                MidiTarget::TapTempo,
                None,
                127,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::ControlChange,
                107,
                MidiTarget::FlashStrobe,
                None,
                127,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::ControlChange,
                108,
                MidiTarget::SpeedFreeze,
                None,
                127,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::ControlChange,
                109,
                MidiTarget::AutoPilotToggle,
                None,
                127,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::ControlChange,
                110,
                MidiTarget::AutoPilotNextScene,
                None,
                127,
                None,
                None,
            );
            push_ex(
                0,
                MidiMessageKind::ControlChange,
                111,
                MidiTarget::Blackout,
                None,
                127,
                None,
                None,
            );
            if let Some(first_hazer) = hazer_lane_ids.first() {
                push_ex(
                    0,
                    MidiMessageKind::Note,
                    89,
                    MidiTarget::HazerArm {
                        lane_id: first_hazer.clone(),
                    },
                    None,
                    5,
                    Some(1),
                    None,
                );
                push_ex(
                    0,
                    MidiMessageKind::Note,
                    79,
                    MidiTarget::HazerBurst {
                        lane_id: first_hazer.clone(),
                    },
                    None,
                    9,
                    Some(1),
                    None,
                );
            }
        }
        MidiControllerPresetId::BehringerXtouchMini => {
            // Main fader CC 9 -> Grand Master (Ch 11 / 0-based 10 is X-Touch Mini default, use Omni for plug-and-play)
            push_ex(
                MIDI_CHANNEL_OMNI,
                MidiMessageKind::ControlChange,
                9,
                MidiTarget::GrandMaster,
                None,
                127,
                None,
                None,
            );
            // 8 rotary encoders CC 1..8 -> Group dimmers across 2 banks
            for (idx, gid) in group_ids.iter().take(16).enumerate() {
                let bank = (idx / 8) as u8;
                let cc = 1 + (idx % 8) as u8;
                push_ex(
                    MIDI_CHANNEL_OMNI,
                    MidiMessageKind::ControlChange,
                    cc,
                    MidiTarget::GroupDimmer {
                        group_id: gid.clone(),
                    },
                    Some(bank),
                    127,
                    None,
                    None,
                );
            }
            // Top 8 buttons Notes 8..15 -> Scene triggers across 2 banks (up to 16 scenes)
            for (idx, sid) in scene_ids.iter().take(16).enumerate() {
                let bank = (idx / 8) as u8;
                let note = 8 + (idx % 8) as u8;
                push_ex(
                    MIDI_CHANNEL_OMNI,
                    MidiMessageKind::Note,
                    note,
                    MidiTarget::SceneTrigger {
                        scene_id: sid.clone(),
                    },
                    Some(bank),
                    127,
                    None,
                    None,
                );
            }
            // Bottom 8 buttons Notes 16..23 -> Live transport & banking
            push_ex(
                MIDI_CHANNEL_OMNI,
                MidiMessageKind::Note,
                16,
                MidiTarget::MidiBankPrev,
                None,
                127,
                None,
                None,
            );
            push_ex(
                MIDI_CHANNEL_OMNI,
                MidiMessageKind::Note,
                17,
                MidiTarget::MidiBankNext,
                None,
                127,
                None,
                None,
            );
            push_ex(
                MIDI_CHANNEL_OMNI,
                MidiMessageKind::Note,
                18,
                MidiTarget::TapTempo,
                None,
                127,
                None,
                None,
            );
            push_ex(
                MIDI_CHANNEL_OMNI,
                MidiMessageKind::Note,
                19,
                MidiTarget::FlashStrobe,
                None,
                127,
                None,
                None,
            );
            push_ex(
                MIDI_CHANNEL_OMNI,
                MidiMessageKind::Note,
                20,
                MidiTarget::SpeedFreeze,
                None,
                127,
                None,
                None,
            );
            push_ex(
                MIDI_CHANNEL_OMNI,
                MidiMessageKind::Note,
                21,
                MidiTarget::AutoPilotToggle,
                None,
                127,
                None,
                None,
            );
            push_ex(
                MIDI_CHANNEL_OMNI,
                MidiMessageKind::Note,
                22,
                MidiTarget::AutoPilotNextScene,
                None,
                127,
                None,
                None,
            );
            push_ex(
                MIDI_CHANNEL_OMNI,
                MidiMessageKind::Note,
                23,
                MidiTarget::Blackout,
                None,
                127,
                None,
                None,
            );
            if let Some(first_hazer) = hazer_lane_ids.first() {
                if group_ids.len() < 8 {
                    push_ex(
                        MIDI_CHANNEL_OMNI,
                        MidiMessageKind::ControlChange,
                        8,
                        MidiTarget::HazerLevel {
                            lane_id: first_hazer.clone(),
                        },
                        None,
                        127,
                        None,
                        None,
                    );
                }
            }
        }
    }
    out
}

#[derive(Debug, Clone)]
struct FaderSlotState {
    last_physical: f32,
    latched_target_key: Option<String>,
}

/// Fader pickup / soft-takeover tracker so non-motorized MIDI faders never jump
/// DMX levels abruptly after bank switches or UI slider edits.
#[derive(Debug, Clone)]
pub struct MidiSoftTakeoverTracker {
    pub enabled: bool,
    pub tolerance: f32,
    slots: HashMap<(u8, u8), FaderSlotState>,
    pending: HashMap<(u8, u8), MidiPickupHint>,
}

impl Default for MidiSoftTakeoverTracker {
    fn default() -> Self {
        Self::new(true)
    }
}

impl MidiSoftTakeoverTracker {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled,
            tolerance: DEFAULT_PICKUP_TOLERANCE,
            slots: HashMap::new(),
            pending: HashMap::new(),
        }
    }

    pub fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        if !enabled {
            self.pending.clear();
        }
    }

    /// Unlatches all faders after a bank switch while preserving each physical fader's last known position.
    pub fn on_bank_switch(&mut self) {
        for slot in self.slots.values_mut() {
            slot.latched_target_key = None;
        }
        self.pending.clear();
    }

    /// Unlatches any fader bound to a specific target key when the UI edits that value directly.
    pub fn notify_software_value_changed(&mut self, target_key: &str) {
        for slot in self.slots.values_mut() {
            if slot.latched_target_key.as_deref() == Some(target_key) {
                slot.latched_target_key = None;
            }
        }
    }

    /// Latches a freshly MIDI-learned fader so the operator can test it immediately after learning.
    pub fn latch_learned_fader(
        &mut self,
        channel: u8,
        controller: u8,
        target_key: &str,
        current_software_value: f32,
    ) {
        let key = (channel, controller);
        self.slots.insert(
            key,
            FaderSlotState {
                last_physical: current_software_value.clamp(0.0, 1.0),
                latched_target_key: Some(target_key.to_string()),
            },
        );
        self.pending.remove(&key);
    }

    pub fn pending_pickups(&self) -> Vec<MidiPickupHint> {
        let mut out: Vec<MidiPickupHint> = self.pending.values().cloned().collect();
        out.sort_by(|a, b| a.target_key.cmp(&b.target_key));
        out
    }

    /// Evaluates an incoming normalized CC value (`0.0..=1.0`) against the target's current software value.
    /// Returns `Some(incoming)` when latched/picked up, or `None` while awaiting pickup.
    pub fn evaluate_cc(
        &mut self,
        channel: u8,
        controller: u8,
        target_key: &str,
        incoming: f32,
        current_software_value: f32,
    ) -> Option<f32> {
        let incoming = incoming.clamp(0.0, 1.0);
        let target_val = current_software_value.clamp(0.0, 1.0);
        let key = (channel, controller);

        if !self.enabled {
            self.slots.insert(
                key,
                FaderSlotState {
                    last_physical: incoming,
                    latched_target_key: Some(target_key.to_string()),
                },
            );
            self.pending.remove(&key);
            return Some(incoming);
        }

        let prev_slot = self.slots.get(&key).cloned();
        let already_latched = prev_slot
            .as_ref()
            .and_then(|s| s.latched_target_key.as_deref())
            == Some(target_key);

        if already_latched {
            // If software value drifted far away without notify, unlatch safely
            if let Some(prev) = prev_slot.as_ref() {
                if (prev.last_physical - target_val).abs() <= self.tolerance * 3.0 {
                    self.slots.insert(
                        key,
                        FaderSlotState {
                            last_physical: incoming,
                            latched_target_key: Some(target_key.to_string()),
                        },
                    );
                    self.pending.remove(&key);
                    return Some(incoming);
                }
            }
        }

        let within_tol = (incoming - target_val).abs() <= self.tolerance;
        let crossed = prev_slot.as_ref().is_some_and(|prev| {
            let d_prev = prev.last_physical - target_val;
            let d_now = incoming - target_val;
            (d_prev <= 0.0 && d_now >= 0.0) || (d_prev >= 0.0 && d_now <= 0.0)
        });

        if within_tol || crossed {
            self.slots.insert(
                key,
                FaderSlotState {
                    last_physical: incoming,
                    latched_target_key: Some(target_key.to_string()),
                },
            );
            self.pending.remove(&key);
            Some(incoming)
        } else {
            self.slots.insert(
                key,
                FaderSlotState {
                    last_physical: incoming,
                    latched_target_key: None,
                },
            );
            let dir = if incoming < target_val { 1 } else { -1 };
            self.pending.insert(
                key,
                MidiPickupHint {
                    target_key: target_key.to_string(),
                    physical_value: incoming,
                    target_value: target_val,
                    direction: dir,
                },
            );
            None
        }
    }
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

/// Matches a `MidiEvent` against configured bindings in Bank 0 (legacy convenience wrapper).
pub fn match_midi_bindings(bindings: &[MidiBindingDef], event: MidiEvent) -> Vec<MidiAction> {
    match_midi_bindings_in_bank(bindings, event, 0)
}

/// Matches a `MidiEvent` against bindings that are global (`bank: None`) or belong to `active_bank`.
pub fn match_midi_bindings_in_bank(
    bindings: &[MidiBindingDef],
    event: MidiEvent,
    active_bank: u8,
) -> Vec<MidiAction> {
    let mut actions = Vec::new();
    for binding in bindings {
        if let Some(b_bank) = binding.bank {
            if b_bank != active_bank {
                continue;
            }
        }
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
                    MidiTarget::GrandMaster => {
                        actions.push(MidiAction::SetGrandMaster { value: norm })
                    }
                    MidiTarget::Blackout => actions.push(MidiAction::ToggleBlackout),
                    MidiTarget::TapTempo => actions.push(MidiAction::TriggerTap),
                    MidiTarget::FlashStrobe => {
                        actions.push(MidiAction::SetFlashStrobe { active: true })
                    }
                    MidiTarget::SpeedMultiplier { multiplier } => {
                        actions.push(MidiAction::SetSpeedMultiplier {
                            multiplier: *multiplier,
                        });
                    }
                    MidiTarget::SpeedFreeze => actions.push(MidiAction::ToggleSpeedFreeze),
                    MidiTarget::GroupDimmer { group_id } => {
                        actions.push(MidiAction::SetGroupDimmer {
                            group_id: group_id.clone(),
                            value: norm,
                        })
                    }
                    MidiTarget::SceneTrigger { scene_id } => {
                        actions.push(MidiAction::ToggleScene {
                            scene_id: scene_id.clone(),
                        })
                    }
                    MidiTarget::AutoPilotToggle => actions.push(MidiAction::ToggleAutoPilot),
                    MidiTarget::AutoPilotLockTier => {
                        actions.push(MidiAction::ToggleAutoPilotLockTier)
                    }
                    MidiTarget::AutoPilotNextScene => actions.push(MidiAction::AutoPilotNextScene),
                    MidiTarget::AutoPilotNextColor => actions.push(MidiAction::AutoPilotNextColor),
                    MidiTarget::MidiBankPrev => actions.push(MidiAction::MidiBankPrev),
                    MidiTarget::MidiBankNext => actions.push(MidiAction::MidiBankNext),
                    MidiTarget::MidiBankSelect { bank } => {
                        actions.push(MidiAction::MidiBankSelect {
                            bank: (*bank).min(MAX_MIDI_BANKS - 1),
                        });
                    }
                    MidiTarget::HazerArm { lane_id } => actions.push(MidiAction::ToggleHazerArm {
                        lane_id: lane_id.clone(),
                    }),
                    MidiTarget::HazerBurst { lane_id } => {
                        actions.push(MidiAction::TriggerHazerBurst {
                            lane_id: lane_id.clone(),
                        })
                    }
                    MidiTarget::HazerLevel { lane_id } => actions.push(MidiAction::SetHazerLevel {
                        lane_id: lane_id.clone(),
                        value: norm,
                    }),
                }
            }
            MidiEvent::NoteOff { channel, note, .. } => {
                if binding.kind != MidiMessageKind::Note || binding.number != note {
                    continue;
                }
                if binding.channel != MIDI_CHANNEL_OMNI && binding.channel != channel {
                    continue;
                }
                match &binding.target {
                    MidiTarget::FlashStrobe => {
                        actions.push(MidiAction::SetFlashStrobe { active: false });
                    }
                    MidiTarget::SceneTrigger { scene_id } => {
                        actions.push(MidiAction::ReleaseMomentaryScene {
                            scene_id: scene_id.clone(),
                        });
                    }
                    _ => {}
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
                    MidiTarget::GrandMaster => {
                        actions.push(MidiAction::SetGrandMaster { value: norm })
                    }
                    MidiTarget::Blackout => {
                        actions.push(MidiAction::SetBlackout { active: pressed })
                    }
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
                    MidiTarget::GroupDimmer { group_id } => {
                        actions.push(MidiAction::SetGroupDimmer {
                            group_id: group_id.clone(),
                            value: norm,
                        })
                    }
                    MidiTarget::SceneTrigger { scene_id } => {
                        if pressed {
                            actions.push(MidiAction::ToggleScene {
                                scene_id: scene_id.clone(),
                            });
                        } else {
                            actions.push(MidiAction::ReleaseMomentaryScene {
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
                    MidiTarget::MidiBankPrev => {
                        if pressed {
                            actions.push(MidiAction::MidiBankPrev);
                        }
                    }
                    MidiTarget::MidiBankNext => {
                        if pressed {
                            actions.push(MidiAction::MidiBankNext);
                        }
                    }
                    MidiTarget::MidiBankSelect { bank } => {
                        if pressed {
                            actions.push(MidiAction::MidiBankSelect {
                                bank: (*bank).min(MAX_MIDI_BANKS - 1),
                            });
                        }
                    }
                    MidiTarget::HazerArm { lane_id } => {
                        if pressed {
                            actions.push(MidiAction::ToggleHazerArm {
                                lane_id: lane_id.clone(),
                            });
                        }
                    }
                    MidiTarget::HazerBurst { lane_id } => {
                        if pressed {
                            actions.push(MidiAction::TriggerHazerBurst {
                                lane_id: lane_id.clone(),
                            });
                        }
                    }
                    MidiTarget::HazerLevel { lane_id } => actions.push(MidiAction::SetHazerLevel {
                        lane_id: lane_id.clone(),
                        value: norm,
                    }),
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
    pub active_bank: u8,
    pub armed_hazer_ids: Vec<String>,
    pub hazer_levels: HashMap<String, f32>,
}

/// Computes outgoing MIDI LED / motorized fader feedback frames for all active-bank & global feedback-enabled bindings.
pub fn compute_midi_feedback_messages(
    bindings: &[MidiBindingDef],
    snapshot: &MidiFeedbackSnapshot,
) -> Vec<[u8; 3]> {
    let mut out = Vec::new();
    for binding in bindings {
        if !binding.feedback_enabled {
            continue;
        }
        if let Some(b_bank) = binding.bank {
            if b_bank != snapshot.active_bank {
                continue;
            }
        }
        let idle_val = binding
            .feedback_idle_value
            .unwrap_or(binding.feedback_off_value);
        let val = match &binding.target {
            MidiTarget::SceneTrigger { scene_id } => {
                if snapshot.active_scene_ids.iter().any(|id| id == scene_id) {
                    binding.feedback_on_value
                } else {
                    idle_val
                }
            }
            MidiTarget::Blackout => {
                if snapshot.blackout {
                    binding.feedback_on_value
                } else {
                    idle_val
                }
            }
            MidiTarget::FlashStrobe => {
                if snapshot.flash_strobe {
                    binding.feedback_on_value
                } else {
                    idle_val
                }
            }
            MidiTarget::SpeedFreeze => {
                if snapshot.speed_frozen {
                    binding.feedback_on_value
                } else {
                    idle_val
                }
            }
            MidiTarget::SpeedMultiplier { multiplier } => {
                if !snapshot.speed_frozen && (snapshot.speed_multiplier - *multiplier).abs() < 0.01
                {
                    binding.feedback_on_value
                } else {
                    idle_val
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
            | MidiTarget::AutoPilotNextColor
            | MidiTarget::MidiBankPrev
            | MidiTarget::MidiBankNext
            | MidiTarget::HazerBurst { .. } => idle_val,
            MidiTarget::MidiBankSelect { bank } => {
                if *bank == snapshot.active_bank {
                    binding.feedback_on_value
                } else {
                    idle_val
                }
            }
            MidiTarget::HazerArm { lane_id } => {
                if snapshot.armed_hazer_ids.iter().any(|id| id == lane_id) {
                    binding.feedback_on_value
                } else {
                    idle_val
                }
            }
            MidiTarget::HazerLevel { lane_id } => {
                let level = snapshot.hazer_levels.get(lane_id).copied().unwrap_or(0.0);
                (level.clamp(0.0, 1.0) * 127.0).round() as u8
            }
            MidiTarget::AutoPilotToggle => {
                if snapshot.autopilot_enabled {
                    binding.feedback_on_value
                } else {
                    idle_val
                }
            }
            MidiTarget::AutoPilotLockTier => {
                if snapshot.autopilot_tier_locked {
                    binding.feedback_on_value
                } else {
                    idle_val
                }
            }
        };
        let out_ch = binding.feedback_channel.unwrap_or(binding.channel);
        out.push(encode_midi_feedback(
            out_ch,
            binding.kind,
            binding.number,
            val,
        ));
    }
    out
}

/// Returns Novation Launchpad Programmer-Mode SysEx initialization message(s) when
/// `port_name` matches a Novation Launchpad MIDI port.
pub fn launchpad_programmer_mode_sysex(port_name: &str) -> Vec<&'static [u8]> {
    const LP_MINI_MK3_PROG: &[u8] = &[0xF0, 0x00, 0x20, 0x29, 0x02, 0x0D, 0x0E, 0x01, 0xF7];
    const LP_X_PROG: &[u8] = &[0xF0, 0x00, 0x20, 0x29, 0x02, 0x0C, 0x0E, 0x01, 0xF7];
    const LP_PRO_MK3_PROG: &[u8] = &[0xF0, 0x00, 0x20, 0x29, 0x02, 0x0E, 0x0E, 0x01, 0xF7];
    const LP_MK2_SESSION: &[u8] = &[0xF0, 0x00, 0x20, 0x29, 0x02, 0x18, 0x22, 0x00, 0xF7];

    let lower = port_name.to_ascii_lowercase();
    if !lower.contains("launchpad") {
        return Vec::new();
    }
    if lower.contains("mini") {
        vec![LP_MINI_MK3_PROG]
    } else if lower.contains("pro") {
        vec![LP_PRO_MK3_PROG, LP_MK2_SESSION]
    } else if lower.contains("launchpad x") || lower.contains("lpx") {
        vec![LP_X_PROG]
    } else {
        // Generic Launchpad port name: send Programmer-Mode SysEx for supported models
        // (each Launchpad model ignores SysEx messages carrying another model's device ID).
        vec![LP_MINI_MK3_PROG, LP_X_PROG, LP_PRO_MK3_PROG, LP_MK2_SESSION]
    }
}

/// Computes the minimal outgoing MIDI frames to transition from `cache` to `next_frames`,
/// automatically emitting LED-off (`0`) frames for any previously lit controls no longer
/// present in `next_frames` (e.g. after switching MIDI banks or removing bindings).
pub fn compute_midi_feedback_diff(
    cache: &mut HashMap<(u8, MidiMessageKind, u8), u8>,
    next_frames: &[[u8; 3]],
) -> Vec<[u8; 3]> {
    let mut next_map: HashMap<(u8, MidiMessageKind, u8), u8> =
        HashMap::with_capacity(next_frames.len());
    for &frame in next_frames {
        let kind = if (frame[0] & 0xF0) == 0xB0 {
            MidiMessageKind::ControlChange
        } else {
            MidiMessageKind::Note
        };
        let ch = frame[0] & 0x0F;
        next_map.insert((ch, kind, frame[1]), frame[2]);
    }

    let mut to_send = Vec::new();

    // 1. Turn off any previously lit LEDs that are no longer mapped in the active bank.
    let stale_keys: Vec<(u8, MidiMessageKind, u8)> = cache
        .iter()
        .filter(|(k, &v)| v != 0 && !next_map.contains_key(*k))
        .map(|(&k, _)| k)
        .collect();
    for (ch, kind, number) in stale_keys {
        to_send.push(encode_midi_feedback(ch, kind, number, 0));
        cache.remove(&(ch, kind, number));
    }

    // 2. Send all newly changed active-bank frames.
    for &frame in next_frames {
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
        to_send.push(frame);
        cache.insert(key, frame[2]);
    }

    to_send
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

    /// Turns off every previously illuminated LED on the connected MIDI output port
    /// and clears the local feedback cache.
    pub fn clear_all_leds(&mut self) {
        let mut cache = self.last_feedback_cache.lock();
        if let Some(ref mut conn) = self.output_conn {
            for (&(ch, kind, number), &val) in cache.iter() {
                if val != 0 {
                    let frame = encode_midi_feedback(ch, kind, number, 0);
                    let _ = conn.send(&frame);
                }
            }
        }
        cache.clear();
    }

    pub fn disconnect_output(&mut self) {
        self.clear_all_leds();
        self.output_conn = None;
        self.connected_output = None;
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

        let mut conn = midi_out.connect(&port, "taktlight-midi-out").map_err(|e| {
            let msg = format!("Failed to open MIDI output '{resolved_name}': {e}");
            self.last_error = Some(msg.clone());
            msg
        })?;

        for sysex in launchpad_programmer_mode_sysex(&resolved_name) {
            let _ = conn.send(sysex);
        }

        self.output_conn = Some(conn);
        self.connected_output = Some(resolved_name.clone());
        self.last_error = None;
        self.last_feedback_cache.lock().clear();
        Ok(resolved_name)
    }

    /// Sends changed LED/fader feedback frames to the connected MIDI output port,
    /// turning off previously lit LEDs that are no longer active (e.g. after bank switch).
    pub fn send_feedback(&mut self, bindings: &[MidiBindingDef], snapshot: &MidiFeedbackSnapshot) {
        let Some(ref mut conn) = self.output_conn else {
            return;
        };
        let frames = compute_midi_feedback_messages(bindings, snapshot);
        let mut cache = self.last_feedback_cache.lock();
        let diff = compute_midi_feedback_diff(&mut cache, &frames);
        for frame in diff {
            let _ = conn.send(&frame);
        }
    }
}

impl Drop for MidiDeviceManager {
    fn drop(&mut self) {
        self.disconnect_output();
        self.disconnect_input();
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
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
            },
            MidiBindingDef {
                id: "b2".into(),
                channel: MIDI_CHANNEL_OMNI,
                kind: MidiMessageKind::Note,
                number: 36,
                target: MidiTarget::SceneTrigger {
                    scene_id: "sc_1".into(),
                },
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
            },
            MidiBindingDef {
                id: "b3".into(),
                channel: MIDI_CHANNEL_OMNI,
                kind: MidiMessageKind::Note,
                number: 40,
                target: MidiTarget::FlashStrobe,
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
            },
            MidiBindingDef {
                id: "b4".into(),
                channel: 1,
                kind: MidiMessageKind::ControlChange,
                number: 10,
                target: MidiTarget::GroupDimmer {
                    group_id: "grp_a".into(),
                },
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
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
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 64,
                feedback_off_value: 5,
                feedback_idle_value: None,
                feedback_channel: None,
            },
            MidiBindingDef {
                id: "b_bo".into(),
                channel: 1,
                kind: MidiMessageKind::Note,
                number: 48,
                target: MidiTarget::Blackout,
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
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

    #[test]
    fn midi_banking_routes_only_active_bank_and_global_bindings() {
        let bindings = vec![
            MidiBindingDef {
                id: "bank0_pad".into(),
                channel: 0,
                kind: MidiMessageKind::Note,
                number: 0,
                target: MidiTarget::SceneTrigger {
                    scene_id: "sc_bank0".into(),
                },
                bank: Some(0),
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
            },
            MidiBindingDef {
                id: "bank1_pad".into(),
                channel: 0,
                kind: MidiMessageKind::Note,
                number: 0,
                target: MidiTarget::SceneTrigger {
                    scene_id: "sc_bank1".into(),
                },
                bank: Some(1),
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
            },
            MidiBindingDef {
                id: "global_bo".into(),
                channel: 0,
                kind: MidiMessageKind::Note,
                number: 107,
                target: MidiTarget::Blackout,
                bank: None,
                feedback_enabled: true,
                feedback_on_value: 127,
                feedback_off_value: 0,
                feedback_idle_value: None,
                feedback_channel: None,
            },
        ];

        let ev = MidiEvent::NoteOn {
            channel: 0,
            note: 0,
            velocity: 127,
        };
        assert_eq!(
            match_midi_bindings_in_bank(&bindings, ev, 0),
            vec![MidiAction::ToggleScene {
                scene_id: "sc_bank0".into()
            }]
        );
        assert_eq!(
            match_midi_bindings_in_bank(&bindings, ev, 1),
            vec![MidiAction::ToggleScene {
                scene_id: "sc_bank1".into()
            }]
        );
        assert_eq!(
            match_midi_bindings_in_bank(
                &bindings,
                MidiEvent::NoteOn {
                    channel: 0,
                    note: 107,
                    velocity: 127
                },
                1
            ),
            vec![MidiAction::ToggleBlackout]
        );
    }

    #[test]
    fn soft_takeover_prevents_fader_jump_on_bank_switch_until_pickup() {
        let mut tracker = MidiSoftTakeoverTracker::new(true);
        // Bank 0: fader picks up at 0.8 (software value is 0.8)
        assert_eq!(tracker.evaluate_cc(0, 48, "group:g1", 0.8, 0.8), Some(0.8));
        assert_eq!(tracker.evaluate_cc(0, 48, "group:g1", 0.9, 0.8), Some(0.9));

        // Switch to Bank 1 where group:g2 is currently at 0.25, physical fader is still at 0.9
        tracker.on_bank_switch();
        assert_eq!(tracker.evaluate_cc(0, 48, "group:g2", 0.85, 0.25), None);
        assert_eq!(tracker.pending_pickups().len(), 1);
        assert_eq!(tracker.pending_pickups()[0].direction, -1); // pull fader down

        // Move closer but still not at 0.25
        assert_eq!(tracker.evaluate_cc(0, 48, "group:g2", 0.45, 0.25), None);
        // Cross 0.25 -> picks up and latches cleanly
        assert_eq!(
            tracker.evaluate_cc(0, 48, "group:g2", 0.20, 0.25),
            Some(0.20)
        );
        assert!(tracker.pending_pickups().is_empty());
        // Now tracks continuously
        assert_eq!(
            tracker.evaluate_cc(0, 48, "group:g2", 0.60, 0.20),
            Some(0.60)
        );
    }

    #[test]
    fn builds_presets_for_all_supported_controllers() {
        let scenes: Vec<String> = (1..=10).map(|i| format!("sc_{i}")).collect();
        let groups: Vec<String> = (1..=4).map(|i| format!("grp_{i}")).collect();
        let hazers = vec!["hz_1".to_string()];

        for info in list_midi_controller_presets() {
            let bindings = build_midi_controller_preset(info.id, &scenes, &groups, &hazers);
            assert!(
                !bindings.is_empty(),
                "preset {:?} should not be empty",
                info.id
            );
            assert!(
                bindings
                    .iter()
                    .any(|b| matches!(b.target, MidiTarget::Blackout)),
                "preset {:?} should bind Blackout",
                info.id
            );
            assert!(
                bindings
                    .iter()
                    .any(|b| matches!(b.target, MidiTarget::MidiBankNext)),
                "preset {:?} should bind MidiBankNext",
                info.id
            );
        }
    }

    #[test]
    fn apc_mini_mk1_vs_mk2_idle_led_and_0x96_full_brightness() {
        let scenes = vec!["sc_a".to_string(), "sc_b".to_string()];
        let mk1 =
            build_midi_controller_preset(MidiControllerPresetId::AkaiApcMiniMk1, &scenes, &[], &[]);
        let mk2 =
            build_midi_controller_preset(MidiControllerPresetId::AkaiApcMiniMk2, &scenes, &[], &[]);

        let snap = MidiFeedbackSnapshot {
            active_scene_ids: vec!["sc_a".to_string()],
            ..Default::default()
        };
        let mk1_frames = compute_midi_feedback_messages(&mk1, &snap);
        // mk1 pad 0 (sc_a active) -> Ch 0 (0x90), Red=3; pad 1 (sc_b idle) -> Ch 0 (0x90), Green=1
        assert!(mk1_frames.contains(&[0x90, 0, 3]));
        assert!(mk1_frames.contains(&[0x90, 1, 1]));

        let mk2_frames = compute_midi_feedback_messages(&mk2, &snap);
        // mk2 pad 0 (sc_a active) -> Ch 6 (0x96, 100% brightness), velocity 5; pad 1 (sc_b idle) -> 0x96, velocity 1
        assert!(mk2_frames.contains(&[0x96, 0, 5]));
        assert!(mk2_frames.contains(&[0x96, 1, 1]));
    }

    #[test]
    fn feedback_diff_clears_stale_leds_on_bank_switch() {
        let bindings = vec![
            MidiBindingDef {
                id: "b0_0".into(),
                channel: 0,
                kind: MidiMessageKind::Note,
                number: 0,
                target: MidiTarget::SceneTrigger {
                    scene_id: "s0".into(),
                },
                bank: Some(0),
                feedback_enabled: true,
                feedback_on_value: 5,
                feedback_off_value: 0,
                feedback_idle_value: Some(1),
                feedback_channel: Some(6),
            },
            MidiBindingDef {
                id: "b0_1".into(),
                channel: 0,
                kind: MidiMessageKind::Note,
                number: 1,
                target: MidiTarget::SceneTrigger {
                    scene_id: "s1".into(),
                },
                bank: Some(0),
                feedback_enabled: true,
                feedback_on_value: 5,
                feedback_off_value: 0,
                feedback_idle_value: Some(1),
                feedback_channel: Some(6),
            },
            MidiBindingDef {
                id: "b1_0".into(),
                channel: 0,
                kind: MidiMessageKind::Note,
                number: 0,
                target: MidiTarget::SceneTrigger {
                    scene_id: "s2".into(),
                },
                bank: Some(1),
                feedback_enabled: true,
                feedback_on_value: 5,
                feedback_off_value: 0,
                feedback_idle_value: Some(1),
                feedback_channel: Some(6),
            },
        ];

        let mut cache = HashMap::new();
        let snap0 = MidiFeedbackSnapshot {
            active_scene_ids: vec!["s0".into()],
            active_bank: 0,
            ..Default::default()
        };
        let diff0 = compute_midi_feedback_diff(
            &mut cache,
            &compute_midi_feedback_messages(&bindings, &snap0),
        );
        assert!(diff0.contains(&[0x96, 0, 5]));
        assert!(diff0.contains(&[0x96, 1, 1]));

        // Switch to bank 1: pad 1 is unmapped in bank 1 and MUST receive LED-off (0)!
        let snap1 = MidiFeedbackSnapshot {
            active_scene_ids: vec!["s0".into()],
            active_bank: 1,
            ..Default::default()
        };
        let diff1 = compute_midi_feedback_diff(
            &mut cache,
            &compute_midi_feedback_messages(&bindings, &snap1),
        );
        assert!(
            diff1.contains(&[0x96, 1, 0]),
            "stale bank-0 pad 1 must turn off: {diff1:?}"
        );
        assert!(
            diff1.contains(&[0x96, 0, 1]),
            "bank-1 pad 0 must show idle state: {diff1:?}"
        );
    }

    #[test]
    fn note_off_emits_release_momentary_scene_and_launchpad_sysex_matches_ports() {
        let bindings = vec![MidiBindingDef {
            id: "flash_sc".into(),
            channel: 0,
            kind: MidiMessageKind::Note,
            number: 12,
            target: MidiTarget::SceneTrigger {
                scene_id: "sc_flash".into(),
            },
            bank: None,
            feedback_enabled: true,
            feedback_on_value: 127,
            feedback_off_value: 0,
            feedback_idle_value: Some(1),
            feedback_channel: None,
        }];
        let off_actions = match_midi_bindings(
            &bindings,
            MidiEvent::NoteOff {
                channel: 0,
                note: 12,
                velocity: 0,
            },
        );
        assert_eq!(
            off_actions,
            vec![MidiAction::ReleaseMomentaryScene {
                scene_id: "sc_flash".into()
            }]
        );

        assert!(!launchpad_programmer_mode_sysex("Launchpad Mini MK3 LPMiniMK3 MIDI").is_empty());
        assert!(!launchpad_programmer_mode_sysex("Launchpad X LPX MIDI").is_empty());
        assert!(launchpad_programmer_mode_sysex("APC mini mk2").is_empty());
    }
}
