import {
  popoutLabelForPanel,
  type ColorMixOverride,
  type CueListRuntime,
  type LiveColorListDef,
  type LiveTabDef,
} from "../../lib/liveControlLogic";
import { synthesizeSimulationBuffer } from "../simRuntime";
import { invokeSafe, isTauriEnvironment } from "../storage";
import type {
  EngineSnapshotDto,
  ShowSnapshotDto,
  StoreGet,
  StoreSet,
  TaktStoreState,
} from "../types";

function resolveCueListStepsSim(state: TaktStoreState, sceneId: string | null) {
  if (!sceneId) return null;
  const scene = state.showState.scenes.find((s) => s.id === sceneId);
  if (!scene) return null;
  for (const blockId of scene.block_refs) {
    const block = state.showState.fx_library.find((b) => b.id === blockId);
    if (!block) continue;
    for (const el of block.elements) {
      if (el.kind === "scene_sequence") {
        return {
          steps: el.steps,
          clearColorMixOnGo: Boolean(el.clear_color_mix_on_go),
        };
      }
    }
  }
  return null;
}

export function createLiveConsoleSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<
  TaktStoreState,
  | "setLiveColorVar"
  | "setColorMixOverride"
  | "releaseColorMixOverride"
  | "clearColorMixOverrides"
  | "upsertColorList"
  | "deleteColorList"
  | "setActiveColorList"
  | "cueListLoad"
  | "cueListGo"
  | "cueListBack"
  | "cueListJump"
  | "cueListStop"
  | "upsertLiveTab"
  | "deleteLiveTab"
  | "reorderLiveTabs"
  | "openPopoutWindow"
  | "closePopoutWindow"
  | "setOpenPopoutPanels"
> {
  return {
    setLiveColorVar: async (slot, hex) => {
      const normalized = hex.trim().toUpperCase();
      if (!normalized) return;
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<EngineSnapshotDto>(
          "set_live_color_var_command",
          { slot, hex: normalized },
          "Failed to set live color variable",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyEngineSnapshot(snap);
        set((state) => ({
          showState: {
            ...state.showState,
            ...(slot === "accent"
              ? { live_accent_color: normalized }
              : { live_main_color: normalized }),
          },
        }));
        return;
      }
      set((state) => ({
        ...(slot === "accent"
          ? { liveAccentColor: normalized }
          : { liveMainColor: normalized }),
        showState: {
          ...state.showState,
          ...(slot === "accent"
            ? { live_accent_color: normalized }
            : { live_main_color: normalized }),
        },
      }));
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    },

    setColorMixOverride: async (targetGroup, hex, fadeSec) => {
      const target = targetGroup.trim() || "all";
      const color = hex.trim().toUpperCase();
      if (!color) return;
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<EngineSnapshotDto>(
          "set_color_mix_override_command",
          { targetGroup: target, hex: color, fadeSec: fadeSec ?? null },
          "Failed to set Color Mix override",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyEngineSnapshot(snap);
        return;
      }
      set((state) => {
        const tNow = state.telemetry.tSec;
        const fade = Math.max(
          0,
          fadeSec ?? state.liveFadeOverrideSec ?? 0.25,
        );
        const maxOrder = state.colorMixOverrides.reduce(
          (acc, ov) => (ov.trigger_order > acc ? ov.trigger_order : acc),
          0n,
        );
        const remaining = state.colorMixOverrides.filter(
          (ov) => ov.target_group !== target,
        );
        const nextOv: ColorMixOverride = {
          target_group: target,
          hex: color,
          trigger_order: maxOrder + 1n,
          activation_t_sec: tNow,
          fade_in_sec: fade,
          release_t_sec: null,
          release_fade_sec: fade,
          release_start_alpha: 1,
        };
        return { colorMixOverrides: [...remaining, nextOv] };
      });
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    },

    releaseColorMixOverride: async (targetGroup, fadeSec) => {
      const target = targetGroup.trim();
      if (!target) return;
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<EngineSnapshotDto>(
          "release_color_mix_override_command",
          { targetGroup: target, fadeSec: fadeSec ?? null },
          "Failed to release Color Mix override",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyEngineSnapshot(snap);
        return;
      }
      set((state) => ({
        colorMixOverrides: state.colorMixOverrides.filter(
          (ov) => ov.target_group !== target,
        ),
      }));
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    },

    clearColorMixOverrides: async (fadeSec) => {
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<EngineSnapshotDto>(
          "clear_color_mix_overrides_command",
          { fadeSec: fadeSec ?? null },
          "Failed to clear Color Mix overrides",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyEngineSnapshot(snap);
        return;
      }
      set({ colorMixOverrides: [] });
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    },

    upsertColorList: async (list) => {
      const normalized: LiveColorListDef = {
        id: list.id.trim(),
        name: list.name.trim(),
        swatches: list.swatches
          .map((sw) => ({
            name: sw.name.trim() || sw.hex.trim().toUpperCase(),
            hex: sw.hex.trim().toUpperCase(),
          }))
          .filter((sw) => Boolean(sw.hex)),
      };
      if (!normalized.id || !normalized.name) return;
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<ShowSnapshotDto>(
          "upsert_color_list_command",
          { list: normalized },
          "Failed to save color list",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyShowSnapshot(snap);
        return;
      }
      set((state) => {
        const prev = state.showState.color_lists ?? [];
        const next = prev.some((l) => l.id === normalized.id)
          ? prev.map((l) => (l.id === normalized.id ? normalized : l))
          : [...prev, normalized];
        return {
          showState: { ...state.showState, color_lists: next },
          _simUndo: [
            ...state._simUndo,
            { show: state.showState, coalesceKey: null },
          ],
          _simRedo: [],
          canUndo: true,
          canRedo: false,
          showRevision: state.showRevision + 1,
          isDirty: true,
          patchToast: "Saved color list",
        };
      });
    },

    deleteColorList: async (listId) => {
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<ShowSnapshotDto>(
          "delete_color_list_command",
          { listId },
          "Failed to delete color list",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyShowSnapshot(snap);
        return;
      }
      set((state) => {
        const next = (state.showState.color_lists ?? []).filter(
          (l) => l.id !== listId,
        );
        const activeId =
          state.showState.active_color_list_id === listId
            ? null
            : state.showState.active_color_list_id ?? null;
        return {
          showState: {
            ...state.showState,
            color_lists: next,
            active_color_list_id: activeId,
          },
          _simUndo: [
            ...state._simUndo,
            { show: state.showState, coalesceKey: null },
          ],
          _simRedo: [],
          canUndo: true,
          canRedo: false,
          showRevision: state.showRevision + 1,
          isDirty: true,
          patchToast: "Deleted color list",
        };
      });
    },

    setActiveColorList: async (listId) => {
      const norm = listId?.trim() || null;
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<ShowSnapshotDto>(
          "set_active_color_list_command",
          { listId: norm },
          "Failed to switch color list",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyShowSnapshot(snap);
        return;
      }
      set((state) => ({
        showState: { ...state.showState, active_color_list_id: norm },
        showRevision: state.showRevision + 1,
        isDirty: true,
      }));
    },

    cueListLoad: async (sceneId) => {
      const norm = sceneId?.trim() || null;
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<EngineSnapshotDto>(
          "cue_list_load_command",
          { sceneId: norm },
          "Failed to load Cue List",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyEngineSnapshot(snap);
        return;
      }
      set((state) => ({
        cueList: {
          loaded_scene_id: norm,
          current_step_index: null,
          active_steps: [],
          next_trigger_order: state.cueList.next_trigger_order,
        },
      }));
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    },

    cueListGo: async (fadeSec) => {
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<EngineSnapshotDto>(
          "cue_list_go_command",
          { fadeSec: fadeSec ?? null },
          "Failed to advance Cue List",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyEngineSnapshot(snap);
        return;
      }
      const state = get();
      const resolved = resolveCueListStepsSim(
        state,
        state.cueList.loaded_scene_id,
      );
      if (!resolved || resolved.steps.length === 0) return;
      const cur = state.cueList.current_step_index;
      const nextIdx =
        cur === null || cur === undefined
          ? 0
          : Math.min(resolved.steps.length - 1, cur + 1);
      await get().cueListJump(nextIdx, fadeSec);
    },

    cueListBack: async (fadeSec) => {
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<EngineSnapshotDto>(
          "cue_list_back_command",
          { fadeSec: fadeSec ?? null },
          "Failed to step back in Cue List",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyEngineSnapshot(snap);
        return;
      }
      const state = get();
      const resolved = resolveCueListStepsSim(
        state,
        state.cueList.loaded_scene_id,
      );
      if (!resolved || resolved.steps.length === 0) return;
      const cur = state.cueList.current_step_index;
      const prevIdx = cur === null || cur === undefined ? 0 : Math.max(0, cur - 1);
      await get().cueListJump(prevIdx, fadeSec);
    },

    cueListJump: async (stepIndex, fadeSec) => {
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<EngineSnapshotDto>(
          "cue_list_jump_command",
          { stepIndex, fadeSec: fadeSec ?? null },
          "Failed to jump to Cue",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyEngineSnapshot(snap);
        return;
      }
      set((state) => {
        const resolved = resolveCueListStepsSim(
          state,
          state.cueList.loaded_scene_id,
        );
        if (!resolved || stepIndex < 0 || stepIndex >= resolved.steps.length) {
          return state;
        }
        const st = resolved.steps[stepIndex];
        const fade = Math.max(0, fadeSec ?? state.liveFadeOverrideSec ?? st.fade_sec);
        const nextOrder = state.cueList.next_trigger_order + 1n;
        const nextCueList: CueListRuntime = {
          loaded_scene_id: state.cueList.loaded_scene_id,
          current_step_index: stepIndex,
          active_steps: [
            {
              step_index: stepIndex,
              scene_id: st.scene_id,
              activation_t_sec: state.telemetry.tSec,
              fade_in_sec: fade,
              release_t_sec: null,
              release_fade_sec: fade,
              release_start_alpha: 1,
              trigger_order: nextOrder,
            },
          ],
          next_trigger_order: nextOrder,
        };
        return {
          cueList: nextCueList,
          ...(resolved.clearColorMixOnGo ? { colorMixOverrides: [] } : {}),
        };
      });
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    },

    cueListStop: async (fadeSec) => {
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<EngineSnapshotDto>(
          "cue_list_stop_command",
          { fadeSec: fadeSec ?? null },
          "Failed to stop Cue List",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyEngineSnapshot(snap);
        return;
      }
      set((state) => ({
        cueList: {
          ...state.cueList,
          current_step_index: null,
          active_steps: [],
        },
      }));
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    },

    upsertLiveTab: async (tab) => {
      const normalized: LiveTabDef = {
        ...tab,
        id: tab.id.trim(),
        name: tab.name.trim(),
      };
      if (!normalized.id || !normalized.name) return;
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<ShowSnapshotDto>(
          "upsert_live_tab_command",
          { tab: normalized },
          "Failed to save Custom Live Tab",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyShowSnapshot(snap);
        return;
      }
      set((state) => {
        const prev = state.showState.live_tabs ?? [];
        const next = prev.some((t) => t.id === normalized.id)
          ? prev.map((t) => (t.id === normalized.id ? normalized : t))
          : [...prev, normalized];
        return {
          showState: { ...state.showState, live_tabs: next },
          _simUndo: [
            ...state._simUndo,
            { show: state.showState, coalesceKey: null },
          ],
          _simRedo: [],
          canUndo: true,
          canRedo: false,
          showRevision: state.showRevision + 1,
          isDirty: true,
          patchToast: "Updated Custom Live Tab",
        };
      });
    },

    deleteLiveTab: async (tabId) => {
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<ShowSnapshotDto>(
          "delete_live_tab_command",
          { tabId },
          "Failed to delete Custom Live Tab",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyShowSnapshot(snap);
        return;
      }
      set((state) => ({
        showState: {
          ...state.showState,
          live_tabs: (state.showState.live_tabs ?? []).filter(
            (t) => t.id !== tabId,
          ),
        },
        _simUndo: [
          ...state._simUndo,
          { show: state.showState, coalesceKey: null },
        ],
        _simRedo: [],
        canUndo: true,
        canRedo: false,
        showRevision: state.showRevision + 1,
        isDirty: true,
        patchToast: "Deleted Custom Live Tab",
      }));
    },

    reorderLiveTabs: async (orderedIds) => {
      if (isTauriEnvironment()) {
        const snap = await invokeSafe<ShowSnapshotDto>(
          "reorder_live_tabs_command",
          { orderedIds },
          "Failed to reorder Custom Live Tabs",
          (msg) => set({ patchToast: msg }),
        );
        if (snap) get().applyShowSnapshot(snap);
        return;
      }
      set((state) => {
        const prev = state.showState.live_tabs ?? [];
        const ordered: LiveTabDef[] = [];
        for (const id of orderedIds) {
          const found = prev.find((t) => t.id === id);
          if (found && !ordered.some((t) => t.id === found.id)) {
            ordered.push(found);
          }
        }
        for (const t of prev) {
          if (!ordered.some((x) => x.id === t.id)) ordered.push(t);
        }
        return {
          showState: { ...state.showState, live_tabs: ordered },
          showRevision: state.showRevision + 1,
          isDirty: true,
        };
      });
    },

    openPopoutWindow: async (panel, title, width, height) => {
      const label = popoutLabelForPanel(panel);
      if (isTauriEnvironment()) {
        const open = await invokeSafe<string[]>(
          "open_popout_window_command",
          {
            panel,
            title: title ?? null,
            width: width ?? null,
            height: height ?? null,
          },
          "Failed to open pop-out window",
          (msg) => set({ patchToast: msg }),
        );
        if (open) set({ openPopoutPanels: open });
        return;
      }
      set((state) => ({
        openPopoutPanels: state.openPopoutPanels.includes(label)
          ? state.openPopoutPanels
          : [...state.openPopoutPanels, label],
      }));
    },

    closePopoutWindow: async (panel) => {
      const label = popoutLabelForPanel(panel);
      if (isTauriEnvironment()) {
        const open = await invokeSafe<string[]>(
          "close_popout_window_command",
          { panel },
          "Failed to close pop-out window",
          (msg) => set({ patchToast: msg }),
        );
        if (open) set({ openPopoutPanels: open });
        return;
      }
      set((state) => ({
        openPopoutPanels: state.openPopoutPanels.filter((l) => l !== label),
      }));
    },

    setOpenPopoutPanels: (labels) => set({ openPopoutPanels: labels }),
  };
}
