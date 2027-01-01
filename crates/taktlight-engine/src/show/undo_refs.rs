use super::xml::{FxElementDef, LiveFaderSource, ShowState};

/// Clears dangling `palette_ref`, `palette_override`, and energy-profile palette IDs
/// referencing `palette_id` so saved `.takt.xml` files never fail deserialization.
pub fn unlink_palette_references(state: &mut ShowState, palette_id: &str) {
    fn clear_el(el: &mut FxElementDef, palette_id: &str) {
        if let FxElementDef::SceneStack {
            inline_overrides, ..
        } = el
        {
            for sub in inline_overrides {
                clear_el(sub, palette_id);
            }
            return;
        }
        if let FxElementDef::StepPhaser { steps, .. } = el {
            for step in steps {
                if step.position_palette_ref.as_deref() == Some(palette_id) {
                    step.position_palette_ref = None;
                }
            }
            return;
        }
        let pref = match el {
            FxElementDef::StaticTrait { palette_ref, .. }
            | FxElementDef::Curve1D { palette_ref, .. }
            | FxElementDef::StepChase { palette_ref, .. }
            | FxElementDef::SpatialShader2D { palette_ref, .. }
            | FxElementDef::Motion2D { palette_ref, .. }
            | FxElementDef::AudioMeter { palette_ref, .. } => Some(palette_ref),
            FxElementDef::SceneSequence { .. }
            | FxElementDef::Strobe { .. }
            | FxElementDef::StepPhaser { .. }
            | FxElementDef::SceneStack { .. } => None,
        };
        if let Some(slot) = pref {
            if slot.as_deref() == Some(palette_id) {
                *slot = None;
            }
        }
    }
    for block in &mut state.fx_library {
        for el in &mut block.elements {
            clear_el(el, palette_id);
        }
    }
    for tl in &mut state.timelines {
        for tr in &mut tl.tracks {
            for clip in &mut tr.clips {
                if clip.palette_override.as_deref() == Some(palette_id) {
                    clip.palette_override = None;
                }
                for el in &mut clip.inline_fx {
                    clear_el(el, palette_id);
                }
            }
        }
    }
    for prof in &mut state.energy_profiles {
        for rule in [
            &mut prof.silence,
            &mut prof.low,
            &mut prof.medium,
            &mut prof.high,
        ] {
            rule.palette_ids.retain(|id| id != palette_id);
        }
    }
}

/// Clears dangling `scenes[].block_refs` and `timelines[].tracks[].clips[].ref_block`
/// referencing `block_id` so saved `.takt.xml` files never fail deserialization.
pub fn unlink_fx_block_references(state: &mut ShowState, block_id: &str) {
    for scene in &mut state.scenes {
        scene.block_refs.retain(|r| r != block_id);
    }
    for tl in &mut state.timelines {
        for tr in &mut tl.tracks {
            for clip in &mut tr.clips {
                if clip.ref_block.as_deref() == Some(block_id) {
                    clip.ref_block = None;
                }
            }
        }
    }
}

/// Clears dangling `scene_id` references from composite `SceneSequence`/`SceneStack` elements
/// and `key_bindings` when a scene is deleted.
pub fn unlink_scene_references(state: &mut ShowState, scene_id: &str) {
    for block in &mut state.fx_library {
        for el in &mut block.elements {
            match el {
                FxElementDef::SceneSequence { steps, .. } => {
                    steps.retain(|st| st.scene_id != scene_id);
                }
                FxElementDef::SceneStack { entries, .. } => {
                    entries.retain(|en| en.scene_id != scene_id);
                }
                _ => {}
            }
        }
    }
    state.key_bindings.retain(|_, sid| sid != scene_id);
    state.live_faders.retain(|f| {
        !matches!(
            &f.source,
            LiveFaderSource::SceneIntensity { scene_id: sid } if sid == scene_id
        )
    });
    for tab in &mut state.live_tabs {
        tab.items.retain(|it| it.scene_id != scene_id);
    }
}

/// Clears dangling `group_id` references from Live Faders when a fixture group is deleted.
pub fn unlink_group_references(state: &mut ShowState, group_id: &str) {
    state.live_faders.retain(|f| {
        !matches!(
            &f.source,
            LiveFaderSource::GroupDimmer { group_id: gid } if gid == group_id
        )
    });
}
