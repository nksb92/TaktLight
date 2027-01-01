use super::{
    MidiBindingDef, MidiControllerPresetId, MidiControllerPresetInfo, MidiMessageKind, MidiTarget,
    MIDI_CHANNEL_OMNI,
};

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
                    3,
                    Some(1),
                    None,
                );
            }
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
                    5,
                    Some(1),
                    Some(6),
                );
            }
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
                    9,
                    Some(1),
                    None,
                );
            }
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
