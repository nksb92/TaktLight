import { autoAppendSceneToLiveTabsSim } from "../../lib/liveGridLogic";
import {
type BeamPaletteDef,
type PositionPaletteDef
} from "../../lib/movingHeadLogic";
import {
synthesizeSimulationBuffer
} from "../simRuntime";
import {
invokeSafe,
isTauriEnvironment
} from "../storage";
import type {
ShowSnapshotDto,
StoreGet,
StoreSet,
TaktStoreState
} from "../types";

export function createPalettesSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<TaktStoreState, "upsertColorPalette" | "deleteColorPalette" | "upsertDimmerPalette" | "deleteDimmerPalette" | "upsertPositionPalette" | "deletePositionPalette" | "upsertBeamPalette" | "deleteBeamPalette" | "upsertGroup" | "deleteGroup" | "upsertFxBlock" | "deleteFxBlock" | "upsertScene" | "deleteScene"> {
  return {
  upsertColorPalette: async (palette) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_color_palette_command",
        { palette },
        "Failed to save color palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.color_palettes.some((p) => p.id === palette.id);
    const nextPalettes = exists
      ? prevShow.color_palettes.map((p) => (p.id === palette.id ? palette : p))
      : [...prevShow.color_palettes, palette];
    set({
      showState: { ...prevShow, color_palettes: nextPalettes },
      patchToast: `Saved color palette ${palette.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  deleteColorPalette: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_color_palette_command",
        { id },
        "Failed to delete color palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        color_palettes: prevShow.color_palettes.filter((p) => p.id !== id),
      },
      patchToast: `Deleted color palette ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  upsertDimmerPalette: async (palette) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_dimmer_palette_command",
        { palette },
        "Failed to save dimmer palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.dimmer_palettes.some((p) => p.id === palette.id);
    const nextPalettes = exists
      ? prevShow.dimmer_palettes.map((p) => (p.id === palette.id ? palette : p))
      : [...prevShow.dimmer_palettes, palette];
    set({
      showState: { ...prevShow, dimmer_palettes: nextPalettes },
      patchToast: `Saved dimmer palette ${palette.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  deleteDimmerPalette: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_dimmer_palette_command",
        { id },
        "Failed to delete dimmer palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        dimmer_palettes: prevShow.dimmer_palettes.filter((p) => p.id !== id),
      },
      patchToast: `Deleted dimmer palette ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  upsertPositionPalette: async (palette) => {
    const panFan = Number.isFinite(palette.pan_fan)
      ? Math.max(-1, Math.min(1, palette.pan_fan as number))
      : 0;
    const tiltFan = Number.isFinite(palette.tilt_fan)
      ? Math.max(-1, Math.min(1, palette.tilt_fan as number))
      : 0;
    const cleanOverrides: Record<string, { pan: number; tilt: number }> = {};
    for (const [fid, ov] of Object.entries(palette.fixture_overrides ?? {})) {
      const k = fid.trim();
      if (k && ov && Number.isFinite(ov.pan) && Number.isFinite(ov.tilt)) {
        cleanOverrides[k] = {
          pan: Math.max(0, Math.min(1, ov.pan)),
          tilt: Math.max(0, Math.min(1, ov.tilt)),
        };
      }
    }
    const clean: PositionPaletteDef = {
      id: palette.id.trim(),
      name: palette.name.trim(),
      pan: Math.max(0, Math.min(1, palette.pan)),
      tilt: Math.max(0, Math.min(1, palette.tilt)),
      ...(Math.abs(panFan) > 1e-6 ? { pan_fan: panFan } : {}),
      ...(Math.abs(tiltFan) > 1e-6 ? { tilt_fan: tiltFan } : {}),
      ...(Object.keys(cleanOverrides).length > 0
        ? { fixture_overrides: cleanOverrides }
        : {}),
    };
    if (!clean.id || !clean.name) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_position_palette_command",
        { palette: clean },
        "Failed to save position palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const cur = prevShow.position_palettes ?? [];
    const exists = cur.some((p) => p.id === clean.id);
    const next = exists ? cur.map((p) => (p.id === clean.id ? clean : p)) : [...cur, clean];
    set({
      showState: { ...prevShow, position_palettes: next },
      patchToast: `Saved position palette ${clean.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  deletePositionPalette: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_position_palette_command",
        { id },
        "Failed to delete position palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        position_palettes: (prevShow.position_palettes ?? []).filter((p) => p.id !== id),
      },
      patchToast: `Deleted position palette ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  upsertBeamPalette: async (palette) => {
    const clean: BeamPaletteDef = {
      ...palette,
      id: palette.id.trim(),
      name: palette.name.trim(),
    };
    if (!clean.id || !clean.name) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_beam_palette_command",
        { palette: clean },
        "Failed to save beam palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const cur = prevShow.beam_palettes ?? [];
    const exists = cur.some((p) => p.id === clean.id);
    const next = exists ? cur.map((p) => (p.id === clean.id ? clean : p)) : [...cur, clean];
    set({
      showState: { ...prevShow, beam_palettes: next },
      patchToast: `Saved beam palette ${clean.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  deleteBeamPalette: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_beam_palette_command",
        { id },
        "Failed to delete beam palette",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        beam_palettes: (prevShow.beam_palettes ?? []).filter((p) => p.id !== id),
      },
      patchToast: `Deleted beam palette ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  upsertGroup: async (group) => {
    const cleanName = group.name.trim();
    const existingGroups = get().showState.groups;
    const duplicate = existingGroups.find(
      (g) =>
        g.id !== group.id &&
        g.name.trim().toLowerCase() === cleanName.toLowerCase(),
    );
    if (duplicate) {
      set({
        patchToast: `Group "${cleanName}" already exists. Choose a unique group name.`,
      });
      return;
    }
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_group_command",
        { group },
        "Failed to save fixture group",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.groups.some((g) => g.id === group.id);
    const nextGroups = exists
      ? prevShow.groups.map((g) => (g.id === group.id ? group : g))
      : [...prevShow.groups, group];
    set({
      showState: { ...prevShow, groups: nextGroups },
      patchToast: `Saved group ${group.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  deleteGroup: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_group_command",
        { id },
        "Failed to delete fixture group",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        groups: prevShow.groups.filter((g) => g.id !== id),
      },
      patchToast: `Deleted group ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  upsertFxBlock: async (block, coalesceKey) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_fx_block_command",
        { block, coalesceKey: coalesceKey ?? null },
        "Failed to save FX block",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.fx_library.some((b) => b.id === block.id);
    const nextBlocks = exists
      ? prevShow.fx_library.map((b) => (b.id === block.id ? block : b))
      : [...prevShow.fx_library, block];
    const lastUndo = state._simUndo[state._simUndo.length - 1];
    const shouldCoalesce =
      Boolean(coalesceKey) && lastUndo?.coalesceKey === coalesceKey;
    const nextUndo = shouldCoalesce
      ? state._simUndo
      : [...state._simUndo, { show: prevShow, coalesceKey: coalesceKey ?? null }];
    set({
      showState: { ...prevShow, fx_library: nextBlocks },
      patchToast: `Saved FX block ${block.name}`,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  deleteFxBlock: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_fx_block_command",
        { id },
        "Failed to delete FX block",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        fx_library: prevShow.fx_library.filter((b) => b.id !== id),
      },
      patchToast: `Deleted FX block ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  upsertScene: async (scene) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "upsert_scene_command",
        { scene },
        "Failed to save scene",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.scenes.some((s) => s.id === scene.id);
    const nextScenes = exists
      ? prevShow.scenes.map((s) => (s.id === scene.id ? scene : s))
      : [...prevShow.scenes, scene];
    const nextLiveTabs = exists
      ? prevShow.live_tabs
      : autoAppendSceneToLiveTabsSim(prevShow.live_tabs, scene.id);
    set({
      showState: { ...prevShow, scenes: nextScenes, live_tabs: nextLiveTabs },
      selectedSceneId: exists ? state.selectedSceneId : scene.id,
      patchToast: `Saved scene ${scene.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  deleteScene: async (id) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "delete_scene_command",
        { id },
        "Failed to delete scene",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const removedScene = prevShow.scenes.find((s) => s.id === id);
    const nextScenes = prevShow.scenes.filter((s) => s.id !== id);
    const nextFxLibrary = prevShow.fx_library.map((blk) => ({
      ...blk,
      elements: blk.elements.map((el) => {
        if (el.kind === "scene_sequence") {
          return {
            ...el,
            steps: el.steps.filter((st) => st.scene_id !== id),
          };
        }
        if (el.kind === "scene_stack") {
          return {
            ...el,
            entries: el.entries.filter((en) => en.scene_id !== id),
          };
        }
        return el;
      }),
    }));
    const nextKeyBindings = Object.fromEntries(
      Object.entries(prevShow.key_bindings ?? {}).filter(([, sid]) => sid !== id),
    );
    const removedFaderIds = new Set(
      (prevShow.live_faders ?? [])
        .filter(
          (f) => f.source.kind === "scene_intensity" && f.source.scene_id === id,
        )
        .map((f) => f.id),
    );
    const nextLiveFaders = (prevShow.live_faders ?? []).filter(
      (f) => !removedFaderIds.has(f.id),
    );
    const nextLiveTabs = (prevShow.live_tabs ?? []).map((tab) => ({
      ...tab,
      items: tab.items.filter((it) => {
        const kind = it.kind ?? "scene";
        if (kind === "scene" && it.scene_id === id) return false;
        if (kind === "fader" && it.fader_id && removedFaderIds.has(it.fader_id)) {
          return false;
        }
        return true;
      }),
    }));
    const nextFlashSceneIds = { ...state.flashSceneIds };
    delete nextFlashSceneIds[id];
    const stopTimeline =
      Boolean(removedScene?.timeline_ref) &&
      state.activeTimelineId === removedScene?.timeline_ref;
    set({
      showState: {
        ...prevShow,
        scenes: nextScenes,
        fx_library: nextFxLibrary,
        key_bindings: nextKeyBindings,
        live_faders: nextLiveFaders,
        live_tabs: nextLiveTabs,
      },
      activeScenes: state.activeScenes.filter((a) => a.scene_id !== id),
      flashSceneIds: nextFlashSceneIds,
      ...(stopTimeline ? { timelinePlaying: false, activeTimelineId: null } : {}),
      selectedSceneId:
        state.selectedSceneId === id
          ? (nextScenes[0]?.id ?? null)
          : state.selectedSceneId,
      multiSelectedSceneIds: state.multiSelectedSceneIds.filter(
        (sid) => sid !== id,
      ),
      patchToast: `Deleted scene ${id}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  };
}
