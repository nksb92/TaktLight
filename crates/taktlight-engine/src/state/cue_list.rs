use serde::{Deserialize, Serialize};

use crate::show::xml::SceneSequenceStepDef;

/// Active or smoothly releasing Color Mix override on a target group (`"all"` or group ID).
/// Sorted by `trigger_order` ascending during evaluation so latest-clicked wins (LTP).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
pub struct ColorMixOverride {
    pub target_group: String,
    pub hex: String,
    pub trigger_order: u64,
    pub activation_t_sec: f64,
    pub fade_in_sec: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release_t_sec: Option<f64>,
    #[serde(default)]
    pub release_fade_sec: f32,
    #[serde(default = "default_one")]
    pub release_start_alpha: f32,
}

fn default_one() -> f32 {
    1.0
}

impl ColorMixOverride {
    pub fn alpha_at(&self, t_sec: f64) -> f32 {
        let elapsed_in = (t_sec - self.activation_t_sec).max(0.0);
        let in_alpha = if self.fade_in_sec > 1e-4 {
            (elapsed_in / (self.fade_in_sec as f64)).clamp(0.0, 1.0) as f32
        } else {
            1.0
        };
        if let Some(rel_t) = self.release_t_sec {
            let elapsed_out = (t_sec - rel_t).max(0.0);
            if self.release_fade_sec > 1e-4 {
                let frac = (1.0 - elapsed_out / (self.release_fade_sec as f64)).clamp(0.0, 1.0);
                (self.release_start_alpha * (frac as f32)).clamp(0.0, 1.0)
            } else {
                0.0
            }
        } else {
            in_alpha
        }
    }

    pub fn is_finished(&self, t_sec: f64) -> bool {
        if let Some(rel_t) = self.release_t_sec {
            let elapsed_out = (t_sec - rel_t).max(0.0);
            elapsed_out >= (self.release_fade_sec.max(0.0) as f64) + 1e-4
        } else {
            false
        }
    }
}

/// Active or smoothly releasing step inside a Manual Cue List (`GO` mode).
/// Uses the same `release_start_alpha` fade math as `ActiveSceneInstance` so rapid
/// double-GO, BACK, and direct jumps crossfade smoothly with zero hard cuts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
pub struct ActiveCueStep {
    pub step_index: usize,
    pub scene_id: String,
    pub activation_t_sec: f64,
    pub fade_in_sec: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release_t_sec: Option<f64>,
    #[serde(default)]
    pub release_fade_sec: f32,
    #[serde(default = "default_one")]
    pub release_start_alpha: f32,
    pub trigger_order: u64,
}

impl ActiveCueStep {
    pub fn alpha_at(&self, t_sec: f64) -> f32 {
        let elapsed_in = (t_sec - self.activation_t_sec).max(0.0);
        let in_alpha = if self.fade_in_sec > 1e-4 {
            (elapsed_in / (self.fade_in_sec as f64)).clamp(0.0, 1.0) as f32
        } else {
            1.0
        };
        if let Some(rel_t) = self.release_t_sec {
            let elapsed_out = (t_sec - rel_t).max(0.0);
            if self.release_fade_sec > 1e-4 {
                let frac = (1.0 - elapsed_out / (self.release_fade_sec as f64)).clamp(0.0, 1.0);
                (self.release_start_alpha * (frac as f32)).clamp(0.0, 1.0)
            } else {
                0.0
            }
        } else {
            in_alpha
        }
    }

    pub fn is_finished(&self, t_sec: f64) -> bool {
        if let Some(rel_t) = self.release_t_sec {
            let elapsed_out = (t_sec - rel_t).max(0.0);
            elapsed_out >= (self.release_fade_sec.max(0.0) as f64) + 1e-4
        } else {
            false
        }
    }
}

/// Live Manual Cue List runtime state (ephemeral `RuntimeControl` plane).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
pub struct CueListRuntime {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loaded_scene_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_step_index: Option<usize>,
    #[serde(default)]
    pub active_steps: Vec<ActiveCueStep>,
    #[serde(default)]
    pub next_trigger_order: u64,
}

impl CueListRuntime {
    pub fn load(&mut self, scene_id: Option<String>, t_sec: f64, fade_sec: f32) {
        let normalized = scene_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if self.loaded_scene_id == normalized {
            return;
        }
        self.stop(t_sec, fade_sec);
        self.loaded_scene_id = normalized;
    }

    pub fn stop(&mut self, t_sec: f64, fade_sec: f32) {
        let fade = fade_sec.max(0.0);
        for step in &mut self.active_steps {
            if step.release_t_sec.is_none() {
                step.release_start_alpha = step.alpha_at(t_sec);
                step.release_t_sec = Some(t_sec);
                step.release_fade_sec = fade;
            }
        }
        self.current_step_index = None;
        self.prune_finished(t_sec);
    }

    pub fn go(
        &mut self,
        steps: &[SceneSequenceStepDef],
        fade_override_sec: Option<f32>,
        t_sec: f64,
    ) -> Option<usize> {
        if steps.is_empty() {
            return None;
        }
        let next_idx = match self.current_step_index {
            None => 0,
            Some(cur) if cur + 1 < steps.len() => cur + 1,
            Some(cur) => cur,
        };
        self.jump(next_idx, steps, fade_override_sec, t_sec)
    }

    pub fn back(
        &mut self,
        steps: &[SceneSequenceStepDef],
        fade_override_sec: Option<f32>,
        t_sec: f64,
    ) -> Option<usize> {
        if steps.is_empty() {
            return None;
        }
        let prev_idx = match self.current_step_index {
            None => 0,
            Some(0) => 0,
            Some(cur) => (cur - 1).min(steps.len() - 1),
        };
        self.jump(prev_idx, steps, fade_override_sec, t_sec)
    }

    pub fn jump(
        &mut self,
        target_index: usize,
        steps: &[SceneSequenceStepDef],
        fade_override_sec: Option<f32>,
        t_sec: f64,
    ) -> Option<usize> {
        let step_def = steps.get(target_index)?;
        let fade = fade_override_sec.unwrap_or(step_def.fade_sec).max(0.0);

        // Smoothly release all currently running cue steps using their live alpha
        for active in &mut self.active_steps {
            if active.release_t_sec.is_none() {
                active.release_start_alpha = active.alpha_at(t_sec);
                active.release_t_sec = Some(t_sec);
                active.release_fade_sec = fade;
            }
        }

        self.next_trigger_order = self.next_trigger_order.wrapping_add(1);
        self.active_steps.push(ActiveCueStep {
            step_index: target_index,
            scene_id: step_def.scene_id.clone(),
            activation_t_sec: t_sec,
            fade_in_sec: fade,
            release_t_sec: None,
            release_fade_sec: fade,
            release_start_alpha: 1.0,
            trigger_order: self.next_trigger_order,
        });
        self.current_step_index = Some(target_index);
        self.prune_finished(t_sec);
        Some(target_index)
    }

    pub fn prune_finished(&mut self, t_sec: f64) {
        self.active_steps.retain(|s| !s.is_finished(t_sec));
    }
}
