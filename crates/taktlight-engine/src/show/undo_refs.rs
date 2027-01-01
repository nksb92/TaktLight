use super::xml::{
    FxElementDef, LiveFaderSource, LiveTabItemDef, LiveTabItemKind, LiveTabTriggerMode, ShowState,
};

pub const LIVE_GRID_DEFAULT_COLS: u16 = 24;

pub fn live_item_default_span(kind: LiveTabItemKind) -> (u16, u16) {
    match kind {
        LiveTabItemKind::Scene => (3, 2),
        LiveTabItemKind::Label => (3, 1),
        LiveTabItemKind::Fader => (1, 4),
    }
}

pub fn find_next_free_live_grid_slot(
    items: &[LiveTabItemDef],
    width: u16,
    height: u16,
    grid_cols: u16,
) -> (u16, u16) {
    let cols = grid_cols.max(width).max(1);
    let rects: Vec<(u16, u16, u16, u16)> = items
        .iter()
        .filter_map(|it| {
            let c = it.col?;
            let r = it.row?;
            let (dw, dh) = live_item_default_span(it.kind);
            let w = it.col_span.unwrap_or(dw).max(1);
            let h = it.row_span.unwrap_or(dh).max(1);
            Some((c, r, w, h))
        })
        .collect();
    let max_row = rects.iter().map(|&(_, r, _, h)| r + h).max().unwrap_or(0);
    for row in 0..=(max_row + 4) {
        for col in 0..=(cols - width) {
            let collides = rects.iter().any(|&(rc, rr, rw, rh)| {
                col < rc + rw && col + width > rc && row < rr + rh && row + height > rr
            });
            if !collides {
                return (col, row);
            }
        }
    }
    (0, max_row)
}

/// Auto-appends a newly created scene into the next open grid slot on every
/// Live Grid Page with `auto_append_scenes == true` that does not already place it.
pub fn auto_append_scene_to_live_tabs(state: &mut ShowState, scene_id: &str) {
    for tab in &mut state.live_tabs {
        if !tab.auto_append_scenes {
            continue;
        }
        let already_present = tab
            .items
            .iter()
            .any(|it| it.kind == LiveTabItemKind::Scene && it.scene_id == scene_id);
        if already_present {
            continue;
        }
        let (col, row) = find_next_free_live_grid_slot(&tab.items, 3, 2, LIVE_GRID_DEFAULT_COLS);
        tab.items.push(LiveTabItemDef {
            id: format!("ti_auto_{}_{}", tab.id, scene_id),
            kind: LiveTabItemKind::Scene,
            scene_id: scene_id.to_string(),
            fader_id: None,
            label: None,
            color: None,
            bg_color: None,
            font_size: None,
            align: None,
            trigger_mode: LiveTabTriggerMode::Inherit,
            hotkey: None,
            section_id: None,
            col: Some(col),
            row: Some(row),
            col_span: Some(3),
            row_span: Some(2),
        });
    }
}

/// Reverts auto-appended scene tiles added by `auto_append_scene_to_live_tabs` for exact undo symmetry.
pub fn revert_auto_appended_scene_from_live_tabs(state: &mut ShowState, scene_id: &str) {
    for tab in &mut state.live_tabs {
        let auto_id = format!("ti_auto_{}_{}", tab.id, scene_id);
        tab.items.retain(|it| it.id != auto_id);
    }
}

/// Clears dangling `fader_id` references from Live Grid Pages when a fader is deleted.
pub fn unlink_fader_references(state: &mut ShowState, fader_id: &str) {
    for tab in &mut state.live_tabs {
        tab.items.retain(|it| {
            !(it.kind == LiveTabItemKind::Fader && it.fader_id.as_deref() == Some(fader_id))
        });
    }
}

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
    let removed_fader_ids: Vec<String> = state
        .live_faders
        .iter()
        .filter(|f| {
            matches!(
                &f.source,
                LiveFaderSource::SceneIntensity { scene_id: sid } if sid == scene_id
            )
        })
        .map(|f| f.id.clone())
        .collect();
    state.live_faders.retain(|f| {
        !matches!(
            &f.source,
            LiveFaderSource::SceneIntensity { scene_id: sid } if sid == scene_id
        )
    });
    for tab in &mut state.live_tabs {
        tab.items.retain(|it| {
            if it.kind == LiveTabItemKind::Scene && it.scene_id == scene_id {
                return false;
            }
            if it.kind == LiveTabItemKind::Fader {
                if let Some(fid) = it.fader_id.as_deref() {
                    if removed_fader_ids.iter().any(|r| r == fid) {
                        return false;
                    }
                }
            }
            true
        });
    }
}

/// Clears dangling `group_id` references from Live Faders when a fixture group is deleted.
pub fn unlink_group_references(state: &mut ShowState, group_id: &str) {
    let removed_fader_ids: Vec<String> = state
        .live_faders
        .iter()
        .filter(|f| {
            matches!(
                &f.source,
                LiveFaderSource::GroupDimmer { group_id: gid } if gid == group_id
            )
        })
        .map(|f| f.id.clone())
        .collect();
    state.live_faders.retain(|f| {
        !matches!(
            &f.source,
            LiveFaderSource::GroupDimmer { group_id: gid } if gid == group_id
        )
    });
    for fid in &removed_fader_ids {
        unlink_fader_references(state, fid);
    }
}
