use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use super::undo::ShowCommand;
use super::xml::{serialize_show_xml, ShowState};
use super::ShowError;

pub const DEFAULT_MAX_UNDO_ENTRIES: usize = 500;
pub const AUTOSAVE_REVISION_INTERVAL: u64 = 20;
pub const AUTOSAVE_TIME_INTERVAL: Duration = Duration::from_secs(60);

#[derive(Debug)]
pub struct UndoHistory {
    revision: u64,
    next_state_id: u64,
    current_state_id: u64,
    saved_state_id: Option<u64>,
    max_entries: usize,
    undo_stack: VecDeque<(ShowCommand, u64)>,
    redo_stack: Vec<(ShowCommand, u64)>,
}

impl Default for UndoHistory {
    fn default() -> Self {
        Self::new(DEFAULT_MAX_UNDO_ENTRIES)
    }
}

impl UndoHistory {
    pub fn new(max_entries: usize) -> Self {
        Self {
            revision: 1,
            next_state_id: 2,
            current_state_id: 1,
            saved_state_id: Some(1),
            max_entries: max_entries.max(1),
            undo_stack: VecDeque::new(),
            redo_stack: Vec::new(),
        }
    }

    fn alloc_state_id(&mut self) -> u64 {
        let id = self.next_state_id;
        self.next_state_id += 1;
        id
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn is_dirty(&self) -> bool {
        self.saved_state_id != Some(self.current_state_id)
    }

    pub fn mark_clean(&mut self) {
        self.saved_state_id = Some(self.current_state_id);
    }

    pub fn mark_dirty(&mut self) {
        self.saved_state_id = None;
    }

    pub fn can_undo(&self) -> bool {
        !self.undo_stack.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo_stack.is_empty()
    }

    pub fn undo_len(&self) -> usize {
        self.undo_stack.len()
    }

    /// Clears undo and redo history (e.g. when opening/importing a project file)
    /// while monotonically advancing `revision` so downstream render plans and UI
    /// state always detect the newly loaded show.
    pub fn clear_and_advance(&mut self) -> u64 {
        self.undo_stack.clear();
        self.redo_stack.clear();
        self.revision += 1;
        let fresh_id = self.alloc_state_id();
        self.current_state_id = fresh_id;
        self.saved_state_id = Some(fresh_id);
        self.revision
    }

    pub fn execute(&mut self, state: &mut ShowState, cmd: ShowCommand) -> Result<u64, ShowError> {
        let prev_state = state.clone();
        let mut next_state = prev_state.clone();
        cmd.apply(&mut next_state)?;
        let stored_cmd = if matches!(
            cmd,
            ShowCommand::DeleteColorPalette { .. }
                | ShowCommand::DeleteDimmerPalette { .. }
                | ShowCommand::DeletePositionPalette { .. }
                | ShowCommand::DeleteBeamPalette { .. }
                | ShowCommand::DeleteFxBlock { .. }
                | ShowCommand::DeleteScene { .. }
                | ShowCommand::DeleteGroup { .. }
                | ShowCommand::DeleteLiveFader { .. }
        ) {
            ShowCommand::ReplaceShowState {
                before: Box::new(prev_state),
                after: Box::new(next_state.clone()),
            }
        } else {
            cmd
        };
        *state = next_state;

        self.redo_stack.clear();
        self.revision += 1;
        let prev_state_id = self.current_state_id;
        let next_state_id = self.alloc_state_id();
        self.current_state_id = next_state_id;

        if self.saved_state_id != Some(prev_state_id) {
            if let Some((top, _)) = self.undo_stack.back_mut() {
                if top.try_merge(stored_cmd.clone()) {
                    return Ok(self.revision);
                }
            }
        }

        if self.undo_stack.len() >= self.max_entries {
            self.undo_stack.pop_front();
        }
        self.undo_stack.push_back((stored_cmd, prev_state_id));
        Ok(self.revision)
    }

    pub fn undo(&mut self, state: &mut ShowState) -> Result<Option<u64>, ShowError> {
        let Some((cmd, prev_state_id)) = self.undo_stack.pop_back() else {
            return Ok(None);
        };
        let mut next_state = state.clone();
        if let Err(err) = cmd.revert(&mut next_state) {
            self.undo_stack.push_back((cmd, prev_state_id));
            return Err(err);
        }
        *state = next_state;
        let undone_state_id = self.current_state_id;
        self.current_state_id = prev_state_id;
        self.redo_stack.push((cmd, undone_state_id));
        self.revision += 1;
        Ok(Some(self.revision))
    }

    pub fn redo(&mut self, state: &mut ShowState) -> Result<Option<u64>, ShowError> {
        let Some((cmd, redone_state_id)) = self.redo_stack.pop() else {
            return Ok(None);
        };
        let mut next_state = state.clone();
        if let Err(err) = cmd.apply(&mut next_state) {
            self.redo_stack.push((cmd, redone_state_id));
            return Err(err);
        }
        *state = next_state;
        let prev_state_id = self.current_state_id;
        self.current_state_id = redone_state_id;
        self.undo_stack.push_back((cmd, prev_state_id));
        self.revision += 1;
        Ok(Some(self.revision))
    }
}

#[derive(Debug)]
pub struct AutosaveManager {
    dirty_revisions: u64,
    last_autosave: Instant,
}

impl Default for AutosaveManager {
    fn default() -> Self {
        Self::new(Instant::now())
    }
}

impl AutosaveManager {
    pub fn new(now: Instant) -> Self {
        Self {
            dirty_revisions: 0,
            last_autosave: now,
        }
    }

    pub fn record_dirty_revision(&mut self) {
        self.dirty_revisions += 1;
    }

    pub fn reset_clean(&mut self, now: Instant) {
        self.dirty_revisions = 0;
        self.last_autosave = now;
    }

    pub fn autosave_path(show_path: &Path) -> PathBuf {
        let mut os_str = show_path.as_os_str().to_os_string();
        os_str.push(".autosave");
        PathBuf::from(os_str)
    }

    pub fn should_autosave(&self, now: Instant) -> bool {
        self.dirty_revisions >= AUTOSAVE_REVISION_INTERVAL
            || (self.dirty_revisions > 0
                && now.duration_since(self.last_autosave) >= AUTOSAVE_TIME_INTERVAL)
    }

    pub fn write_autosave(
        &mut self,
        show_path: &Path,
        show: &ShowState,
        now: Instant,
    ) -> Result<PathBuf, ShowError> {
        let xml = serialize_show_xml(show)?;
        let path = Self::autosave_path(show_path);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&path, xml)?;
        self.reset_clean(now);
        Ok(path)
    }

    pub fn has_newer_autosave(show_path: &Path) -> bool {
        let auto = Self::autosave_path(show_path);
        let Ok(auto_meta) = fs::metadata(&auto) else {
            return false;
        };
        let Ok(auto_time) = auto_meta.modified() else {
            return false;
        };
        let Ok(show_meta) = fs::metadata(show_path) else {
            return true;
        };
        let Ok(show_time) = show_meta.modified() else {
            return true;
        };
        auto_time > show_time
    }
}
