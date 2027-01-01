mod block;
mod block_fx;
mod clock;
mod composite;
mod eval;
mod helpers;
mod live_pass;

pub use clock::{
    clip_alpha_at, effective_transition_sec, integrate_tempo_map_beats, ActiveSceneInstance,
    BeatClockAnchor, TapSyncMode, SPEED_MULTIPLIER_PRESETS,
};
pub use eval::{
    evaluate_scenes_and_live_layers, evaluate_scenes_and_live_layers_with_audio_clock,
    evaluate_scenes_and_live_layers_with_state,
};
pub use helpers::compute_scene_sequence_duration_sec;

#[cfg(test)]
mod tests;
