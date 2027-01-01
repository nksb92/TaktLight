import { invoke } from "@tauri-apps/api/core";
import {
type FxBlockDef,
type FxElementDef,
type SceneDef,
type TimelineDef
} from "../../lib/mixerLogic";
import {
compactCellTargets,
expandTargetRange,
ShowStateDto
} from "../../lib/patchLogic";
import {
synthesizeSimulationBuffer
} from "../simRuntime";
import {
invokeSafe,
isTauriEnvironment
} from "../storage";
import type {
GroupMixerStripState,
ShowSnapshotDto,
StoreGet,
StoreSet,
TaktStoreState
} from "../types";

export function createStudioSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<TaktStoreState, "setStudioOutputMode" | "setStudioSubMode" | "selectSceneForEdit" | "setBankDefaultFade" | "createQuickSceneInBank" | "createSceneBank" | "reorderSceneBanks" | "renameSceneBank" | "deleteSceneBank" | "toggleBankStackable" | "setBankColor" | "setBankEnergyTier" | "setBankAutoPilotRole" | "releaseBankScenes" | "toggleSelectFixtureInstance" | "setSelectedFixtureIds" | "createGroupFromSelectedFixtures" | "duplicateScene" | "batchUpdateSelectedScenes" | "toggleSceneFlashMode" | "makeFxBlockUniqueForScene" | "updateGroupMixerStrip" | "captureLiveSnapshotToScene" | "setMappingOverlayMode" | "setSelectedMappingTarget" | "bindKeyToTarget" | "bindMidiToTarget" | "applyCellSelectionPattern" | "setSelectedCellIndices" | "toggleCellSelection" | "clearSelections" | "setActiveGroupFilterId" | "setCanvasOrderRule" | "setActiveShaderGizmoBlockId" | "setDraggingSceneId"> {
  return {
  setStudioOutputMode: (mode) => {
    set({ studioOutputMode: mode, studioBlindMode: mode === "blind" });
    if (!isTauriEnvironment()) {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },


  setStudioSubMode: (mode) => set({ studioSubMode: mode }),


  selectSceneForEdit: (sceneId, multiSelect = false) => {
    const prev = get();
    const target = sceneId
      ? prev.showState.scenes.find((s) => s.id === sceneId) ?? null
      : null;
    const clearingPausedTimeline =
      Boolean(prev.activeTimelineId) &&
      !prev.timelinePlaying &&
      !target?.timeline_ref;

    set((state) => {
      const nextTimelineId = target?.timeline_ref
        ? target.timeline_ref
        : clearingPausedTimeline
          ? null
          : state.activeTimelineId;
      if (!multiSelect || !sceneId) {
        return {
          selectedSceneId: sceneId,
          multiSelectedSceneIds: sceneId ? [sceneId] : [],
          activeTimelineId: nextTimelineId,
        };
      }
      const exists = state.multiSelectedSceneIds.includes(sceneId);
      const nextMulti = exists
        ? state.multiSelectedSceneIds.filter((id) => id !== sceneId)
        : [...state.multiSelectedSceneIds, sceneId];
      return {
        selectedSceneId: sceneId,
        multiSelectedSceneIds: nextMulti,
        activeTimelineId: nextTimelineId,
      };
    });
    if (isTauriEnvironment()) {
      if (target?.timeline_ref && prev.activeTimelineId !== target.timeline_ref) {
        void get().setTimelineTransport(target.timeline_ref, false, 0);
      } else if (clearingPausedTimeline) {
        void get().setTimelineTransport(null, false, 0);
      }
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },


  setBankDefaultFade: (bank, fadeInSec, fadeOutSec) => {
    const key = bank.trim();
    set((state) => ({
      bankDefaultFades: {
        ...state.bankDefaultFades,
        [key]: {
          fadeInSec: Math.max(0, fadeInSec),
          fadeOutSec: Math.max(0, fadeOutSec),
        },
      },
    }));
  },


  createQuickSceneInBank: async (bank) => {
    const state = get();
    const normBank = bank && bank.trim() ? bank.trim() : null;
    if (normBank && !state.sceneBanks.includes(normBank)) {
      set({ sceneBanks: [...state.sceneBanks, normBank] });
    }
    const defaults = normBank
      ? (state.bankDefaultFades[normBank] ?? { fadeInSec: 0, fadeOutSec: 0 })
      : { fadeInSec: 0, fadeOutSec: 0 };

    let seq = state.showState.scenes.length + 1;
    while (state.showState.scenes.some((s) => s.id === `sc_scene_${seq}`)) {
      seq += 1;
    }
    const sceneId = `sc_scene_${seq}`;
    const sceneName = normBank ? `Scene ${seq}` : `Overlay ${seq}`;

    // #98: Default newly created scenes to the active 2D selection (cells -> fixtures -> active group -> null/All)
    let defaultTargetGroup: string | null = null;
    if (state.selectedCellIndices.length > 0) {
      const cellRefs = Array.from(
        new Set(
          state.selectedCellIndices
            .map((idx) => state.compiledCells[idx])
            .filter((c): c is NonNullable<typeof c> => Boolean(c))
            .map((c) => `${c.fixture_id}:${c.cell_index}`),
        ),
      );
      if (cellRefs.length > 0) {
        defaultTargetGroup = cellRefs.join(",");
      }
    } else if (state.selectedFixtureIds.length > 0) {
      const fxRefs = Array.from(new Set(state.selectedFixtureIds));
      if (fxRefs.length > 0) {
        defaultTargetGroup = fxRefs.join(",");
      }
    } else if (
      state.activeGroupFilterId &&
      state.showState.groups.some((g) => g.id === state.activeGroupFilterId)
    ) {
      defaultTargetGroup = state.activeGroupFilterId;
    }

    const newScene: SceneDef = {
      id: sceneId,
      name: sceneName,
      bank: normBank,
      target_group: defaultTargetGroup,
      priority: 5,
      fade_in_sec: defaults.fadeInSec,
      fade_out_sec: defaults.fadeOutSec,
      duration_value: 4,
      duration_unit: "beats",
      block_refs: [],
    };

    const shouldClearTimeline =
      Boolean(state.activeTimelineId) && !state.timelinePlaying;

    if (isTauriEnvironment()) {
      await get().upsertScene(newScene);
      if (shouldClearTimeline) {
        await get().setTimelineTransport(null, false, 0);
      }
      set({
        selectedSceneId: sceneId,
        multiSelectedSceneIds: [sceneId],
      });
      return newScene;
    }

    const prevShow = structuredClone(state.showState);
    const nextShow: ShowStateDto = {
      ...prevShow,
      scenes: [...prevShow.scenes, newScene],
    };
    const nextRev = state.showRevision + 1;
    set({
      showState: nextShow,
      ...(shouldClearTimeline ? { activeTimelineId: null } : {}),
      selectedSceneId: sceneId,
      multiSelectedSceneIds: [sceneId],
      patchToast: `Created ${sceneName}`,
      showRevision: nextRev,
      isDirty: nextRev !== state.savedRevision,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    return newScene;
  },


  createSceneBank: (bankName) => {
    const clean = bankName.trim();
    if (!clean) return;
    set((state) => ({
      sceneBanks: state.sceneBanks.includes(clean)
        ? state.sceneBanks
        : [...state.sceneBanks, clean],
    }));
  },


  reorderSceneBanks: (fromBank, toBank) => {
    const from = fromBank.trim();
    const to = toBank.trim();
    if (!from || !to || from === to) return;
    set((state) => {
      const ordered: string[] = [];
      for (const b of state.sceneBanks) {
        const clean = b.trim();
        if (clean && !ordered.includes(clean)) ordered.push(clean);
      }
      for (const sc of state.showState.scenes) {
        const clean = sc.bank?.trim();
        if (clean && !ordered.includes(clean)) ordered.push(clean);
      }
      const fromIdx = ordered.indexOf(from);
      const toIdx = ordered.indexOf(to);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return state;
      const next = [...ordered];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { sceneBanks: next };
    });
  },


  renameSceneBank: async (oldName, newName) => {
    const from = oldName.trim();
    const to = newName.trim();
    if (!from || !to || from === to) return;
    const state = get();
    const nextBanks = Array.from(
      new Set(state.sceneBanks.map((b) => (b === from ? to : b))),
    );
    const nextStackable = { ...state.stackableBanks };
    if (from in nextStackable) {
      nextStackable[to] = nextStackable[from];
      delete nextStackable[from];
    }
    const nextFades = { ...state.bankDefaultFades };
    if (from in nextFades) {
      nextFades[to] = nextFades[from];
      delete nextFades[from];
    }
    const nextColors = { ...state.bankColors };
    if (from in nextColors) {
      nextColors[to] = nextColors[from];
      delete nextColors[from];
    }
    const nextEnergyTiers = { ...state.bankEnergyTiers };
    if (from in nextEnergyTiers) {
      nextEnergyTiers[to] = nextEnergyTiers[from];
      delete nextEnergyTiers[from];
    }
    const nextColorBanks = state.autopilotColorBanks.map((b) =>
      b === from ? to : b,
    );

    if (isTauriEnvironment()) {
      set({
        sceneBanks: nextBanks,
        stackableBanks: nextStackable,
        bankDefaultFades: nextFades,
        bankColors: nextColors,
        bankEnergyTiers: nextEnergyTiers,
        autopilotColorBanks: nextColorBanks,
      });
      const snap = await invokeSafe<ShowSnapshotDto>(
        "rename_scene_bank_command",
        { oldName: from, newName: to },
        "Failed to rename scene bank",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyShowSnapshot(snap);
      }
      set((s) => ({
        sceneBanks: Array.from(
          new Set(
            s.sceneBanks
              .filter((b) => b !== from)
              .concat(nextBanks.includes(to) ? [] : [to]),
          ),
        ),
      }));
      return;
    }

    const prevShow = state.showState;
    const hasAffected = prevShow.scenes.some(
      (s) => s.bank?.trim() === from,
    );
    if (!hasAffected) {
      set({
        showState: {
          ...prevShow,
          bank_colors: nextColors,
          bank_energy_tiers: nextEnergyTiers,
          autopilot_color_banks: nextColorBanks,
        },
        sceneBanks: nextBanks,
        stackableBanks: nextStackable,
        bankDefaultFades: nextFades,
        bankColors: nextColors,
        bankEnergyTiers: nextEnergyTiers,
        autopilotColorBanks: nextColorBanks,
      });
      return;
    }
    const nextShow: ShowStateDto = {
      ...prevShow,
      bank_colors: nextColors,
      bank_energy_tiers: nextEnergyTiers,
      autopilot_color_banks: nextColorBanks,
      scenes: prevShow.scenes.map((sc) =>
        sc.bank?.trim() === from ? { ...sc, bank: to } : sc,
      ),
    };
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    set({
      showState: nextShow,
      sceneBanks: nextBanks,
      stackableBanks: nextStackable,
      bankDefaultFades: nextFades,
      bankColors: nextColors,
      bankEnergyTiers: nextEnergyTiers,
      autopilotColorBanks: nextColorBanks,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  deleteSceneBank: async (bankName) => {
    const target = bankName.trim();
    if (!target) return;
    const state = get();
    const remainingBanks = state.sceneBanks.filter((b) => b !== target);
    const nextBanks = remainingBanks.length > 0 ? remainingBanks : ["Bank 1"];
    const toRemove = state.showState.scenes.filter(
      (s) => s.bank?.trim() === target,
    );
    for (const sc of toRemove) {
      await get().deleteScene(sc.id);
    }
    set((state) => {
      const nextColors = { ...state.bankColors };
      delete nextColors[target];
      const nextEnergyTiers = { ...state.bankEnergyTiers };
      delete nextEnergyTiers[target];
      const nextColorBanks = state.autopilotColorBanks.filter(
        (b) => b !== target,
      );
      return {
        sceneBanks: nextBanks,
        bankColors: nextColors,
        bankEnergyTiers: nextEnergyTiers,
        autopilotColorBanks: nextColorBanks,
        showState: {
          ...state.showState,
          bank_colors: nextColors,
          bank_energy_tiers: nextEnergyTiers,
          autopilot_color_banks: nextColorBanks,
        },
      };
    });
    if (isTauriEnvironment()) {
      void invoke("set_bank_color_command", {
        bankName: target,
        color: null,
      }).catch(() => undefined);
      void invoke("set_bank_autopilot_role_command", {
        bankName: target,
        role: null,
      }).catch(() => undefined);
    }
  },


  toggleBankStackable: (bankName) => {
    const target = bankName.trim();
    if (!target) return;
    set((state) => ({
      stackableBanks: {
        ...state.stackableBanks,
        [target]: !state.stackableBanks[target],
      },
    }));
  },


  setBankColor: (bankName, color) => {
    const target = bankName.trim();
    if (!target) return;
    const clean = color?.trim() || null;
    if (isTauriEnvironment()) {
      void invoke<ShowSnapshotDto>("set_bank_color_command", {
        bankName: target,
        color: clean,
      })
        .then((snap) => {
          if (snap) get().applyShowSnapshot(snap);
        })
        .catch(() => undefined);
      return;
    }
    set((state) => {
      const prevShow = structuredClone(state.showState);
      const nextColors = { ...state.bankColors };
      if (!clean) {
        delete nextColors[target];
      } else {
        nextColors[target] = clean;
      }
      return {
        bankColors: nextColors,
        showState: {
          ...prevShow,
          bank_colors: nextColors,
        },
        _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
        _simRedo: [],
        showRevision: state.showRevision + 1,
        isDirty: true,
        canUndo: true,
        canRedo: false,
      };
    });
  },


  setBankEnergyTier: (bankName, tier) => {
    get().setBankAutoPilotRole(bankName, tier);
  },


  setBankAutoPilotRole: (bankName, role) => {
    const target = bankName.trim();
    if (!target) return;
    if (isTauriEnvironment()) {
      void invoke<ShowSnapshotDto>("set_bank_autopilot_role_command", {
        bankName: target,
        role,
      })
        .then((snap) => {
          if (snap) get().applyShowSnapshot(snap);
        })
        .catch(() => undefined);
      return;
    }
    set((state) => {
      const prevShow = structuredClone(state.showState);
      const nextTiers = { ...state.bankEnergyTiers };
      delete nextTiers[target];
      const nextColorBanks = state.autopilotColorBanks.filter(
        (b) => b !== target,
      );
      if (role === "color") {
        nextColorBanks.push(target);
      } else if (role) {
        nextTiers[target] = role;
      }
      return {
        bankEnergyTiers: nextTiers,
        autopilotColorBanks: nextColorBanks,
        showState: {
          ...prevShow,
          bank_energy_tiers: nextTiers,
          autopilot_color_banks: nextColorBanks,
        },
        _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
        _simRedo: [],
        showRevision: state.showRevision + 1,
        isDirty: true,
        canUndo: true,
        canRedo: false,
      };
    });
  },


  releaseBankScenes: async (bankName, tSec) => {
    const target = bankName.trim();
    if (!target) return;
    const scenesInBank = get().showState.scenes.filter(
      (s) => s.bank === target,
    );
    for (const sc of scenesInBank) {
      const isActive = get().activeScenes.some(
        (a) => a.scene_id === sc.id && a.release_t_sec === null,
      );
      if (isActive) {
        await get().releaseScene(sc.id, tSec);
      }
    }
  },


  toggleSelectFixtureInstance: (id, additive = true) => {
    set((state) => {
      if (!additive) {
        return {
          selectedFixtureIds: [id],
          selectedFixtureInstanceId: id,
        };
      }
      const exists = state.selectedFixtureIds.includes(id);
      const nextIds = exists
        ? state.selectedFixtureIds.filter((x) => x !== id)
        : [...state.selectedFixtureIds, id];
      return {
        selectedFixtureIds: nextIds,
        selectedFixtureInstanceId:
          nextIds.length > 0 ? nextIds[nextIds.length - 1] : null,
      };
    });
  },


  setSelectedFixtureIds: (ids) =>
    set({
      selectedFixtureIds: ids,
      selectedFixtureInstanceId: ids[0] ?? null,
    }),


  createGroupFromSelectedFixtures: async (groupName) => {
    const state = get();
    const clean = groupName.trim() || `Group ${state.showState.groups.length + 1}`;
    const duplicate = state.showState.groups.find(
      (g) => g.name.trim().toLowerCase() === clean.toLowerCase(),
    );
    if (duplicate) {
      set({
        patchToast: `Group "${clean}" already exists. Choose a unique group name.`,
      });
      return;
    }
    const slugBase = `grp_${clean.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "group"}`;
    let gid = slugBase;
    let suffix = 2;
    while (state.showState.groups.some((g) => g.id === gid)) {
      gid = `${slugBase}_${suffix}`;
      suffix += 1;
    }

    let targets: string[] = [];
    if (state.selectedCellIndices.length > 0) {
      const selectedCells = state.selectedCellIndices
        .map((idx) => state.compiledCells[idx])
        .filter((c): c is NonNullable<typeof c> => Boolean(c));
      targets = compactCellTargets(selectedCells);
    } else if (state.selectedFixtureIds.length > 0) {
      targets = [...state.selectedFixtureIds];
    } else if (state.selectedFixtureInstanceId) {
      targets = [state.selectedFixtureInstanceId];
    } else {
      targets = state.showState.patch.map((f) => f.id);
    }

    await get().upsertGroup({
      id: gid,
      name: clean,
      order: state.canvasOrderRule,
      targets,
    });
    set({ activeGroupFilterId: gid });
  },


  duplicateScene: async (sceneId) => {
    const state = get();
    const src = state.showState.scenes.find((s) => s.id === sceneId);
    if (!src) return null;
    let suffix = 2;
    while (state.showState.scenes.some((s) => s.id === `${src.id}_copy_${suffix}`)) {
      suffix += 1;
    }

    // Deep-clone referenced FX blocks so editing the copy never mutates the original scene
    const usedBlockIds = new Set(state.showState.fx_library.map((b) => b.id));
    const clonedBlockRefs: string[] = [];
    for (const blockId of src.block_refs) {
      const origBlock = state.showState.fx_library.find((b) => b.id === blockId);
      if (!origBlock) {
        clonedBlockRefs.push(blockId);
        continue;
      }
      let blkSuffix = 2;
      let newBlockId = `${origBlock.id}_copy_${blkSuffix}`;
      while (usedBlockIds.has(newBlockId)) {
        blkSuffix += 1;
        newBlockId = `${origBlock.id}_copy_${blkSuffix}`;
      }
      usedBlockIds.add(newBlockId);
      const clonedBlock: FxBlockDef = {
        ...structuredClone(origBlock),
        id: newBlockId,
      };
      await get().upsertFxBlock(clonedBlock);
      clonedBlockRefs.push(newBlockId);
    }

    // Deep-clone referenced Timeline if this is a timeline scene
    let clonedTimelineRef: string | null | undefined = src.timeline_ref;
    if (src.timeline_ref) {
      const origTl = state.showState.timelines.find(
        (t) => t.id === src.timeline_ref,
      );
      if (origTl) {
        const usedTlIds = new Set(state.showState.timelines.map((t) => t.id));
        let tlSuffix = 2;
        let newTlId = `${origTl.id}_copy_${tlSuffix}`;
        while (usedTlIds.has(newTlId)) {
          tlSuffix += 1;
          newTlId = `${origTl.id}_copy_${tlSuffix}`;
        }
        const clonedTl: TimelineDef = {
          ...structuredClone(origTl),
          id: newTlId,
          name: `${origTl.name} Copy`,
        };
        await get().upsertTimeline(clonedTl);
        clonedTimelineRef = newTlId;
      }
    }

    const copy: SceneDef = {
      ...structuredClone(src),
      id: `${src.id}_copy_${suffix}`,
      name: `${src.name} Copy`,
      block_refs: clonedBlockRefs,
      timeline_ref: clonedTimelineRef,
    };
    await get().upsertScene(copy);
    set({
      selectedSceneId: copy.id,
      multiSelectedSceneIds: [copy.id],
    });
    return copy;
  },


  batchUpdateSelectedScenes: async (patch) => {
    const state = get();
    const ids = new Set(state.multiSelectedSceneIds);
    if (ids.size === 0) return;

    if (isTauriEnvironment()) {
      for (const sc of state.showState.scenes) {
        if (!ids.has(sc.id)) continue;
        await get().upsertScene({
          ...sc,
          fade_in_sec: patch.fade_in_sec ?? sc.fade_in_sec,
          fade_out_sec: patch.fade_out_sec ?? sc.fade_out_sec,
          priority: patch.priority ?? sc.priority,
          bank: patch.bank !== undefined ? patch.bank : sc.bank,
        });
      }
      return;
    }

    const prevShow = structuredClone(state.showState);
    const nextScenes = prevShow.scenes.map((sc) =>
      ids.has(sc.id)
        ? {
            ...sc,
            fade_in_sec:
              patch.fade_in_sec !== undefined
                ? Math.max(0, patch.fade_in_sec)
                : sc.fade_in_sec,
            fade_out_sec:
              patch.fade_out_sec !== undefined
                ? Math.max(0, patch.fade_out_sec)
                : sc.fade_out_sec,
            priority:
              patch.priority !== undefined
                ? Math.max(0, Math.min(10, Math.round(patch.priority)))
                : sc.priority,
            bank: patch.bank !== undefined ? patch.bank : sc.bank,
          }
        : sc,
    );
    set({
      showState: { ...prevShow, scenes: nextScenes },
      patchToast: `Updated ${ids.size} scene(s)`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  toggleSceneFlashMode: (sceneId) => {
    const state = get();
    const nextFlash = !state.flashSceneIds[sceneId];
    set({
      flashSceneIds: {
        ...state.flashSceneIds,
        [sceneId]: nextFlash,
      },
    });
    const scene = state.showState.scenes.find((s) => s.id === sceneId);
    if (scene) {
      void get().upsertScene({ ...scene, flash_mode: nextFlash });
    }
  },


  makeFxBlockUniqueForScene: async (sceneId, blockId) => {
    const state = get();
    const scene = state.showState.scenes.find((s) => s.id === sceneId);
    const block = state.showState.fx_library.find((b) => b.id === blockId);
    if (!scene || !block) return null;

    let idx = 2;
    while (state.showState.fx_library.some((b) => b.id === `${block.id}_u${idx}`)) {
      idx += 1;
    }
    const uniqueBlock: FxBlockDef = {
      ...structuredClone(block),
      id: `${block.id}_u${idx}`,
      name: `${block.name} (Unique)`,
    };
    const updatedScene: SceneDef = {
      ...scene,
      block_refs: scene.block_refs.map((r) => (r === blockId ? uniqueBlock.id : r)),
    };

    if (isTauriEnvironment()) {
      await get().upsertFxBlock(uniqueBlock);
      await get().upsertScene(updatedScene);
      return uniqueBlock;
    }

    const prevShow = structuredClone(state.showState);
    const nextShow: ShowStateDto = {
      ...prevShow,
      fx_library: [...prevShow.fx_library, uniqueBlock],
      scenes: prevShow.scenes.map((s) => (s.id === sceneId ? updatedScene : s)),
    };
    set({
      showState: nextShow,
      patchToast: `Created unique FX block ${uniqueBlock.name}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    return uniqueBlock;
  },


  updateGroupMixerStrip: (groupId, patch) => {
    set((state) => {
      const prev: GroupMixerStripState = state.groupMixerStrips[groupId] ?? {
        dimmer: 1.0,
        hueShiftDeg: 0,
        saturation: 1.0,
        strobeEnabled: false,
        strobeHz: 8,
        mode: "normal",
        flashActive: false,
        exclusiveFlashActive: false,
      };
      const nextStrips = { ...state.groupMixerStrips };
      if (patch.exclusiveFlashActive) {
        for (const key of Object.keys(nextStrips)) {
          if (key !== groupId) {
            nextStrips[key] = { ...nextStrips[key], exclusiveFlashActive: false };
          }
        }
      }
      if (patch.mode === "exclusive_full") {
        for (const key of Object.keys(nextStrips)) {
          if (key !== groupId && nextStrips[key].mode === "exclusive_full") {
            nextStrips[key] = { ...nextStrips[key], mode: "normal" };
          }
        }
      }
      nextStrips[groupId] = { ...prev, ...patch };
      const persistedStrip = {
        dimmer: nextStrips[groupId].dimmer,
        hue_shift_deg: nextStrips[groupId].hueShiftDeg,
        saturation: nextStrips[groupId].saturation,
        strobe_enabled: nextStrips[groupId].strobeEnabled,
        strobe_hz: nextStrips[groupId].strobeHz,
        mode: nextStrips[groupId].mode,
      };
      return {
        groupMixerStrips: nextStrips,
        showState: {
          ...state.showState,
          group_mixer_strips: {
            ...(state.showState.group_mixer_strips ?? {}),
            [groupId]: persistedStrip,
          },
        },
      };
    });
    if (isTauriEnvironment()) {
      const strip = get().groupMixerStrips[groupId];
      if (strip) {
        void invoke("set_group_mixer_strip_command", {
          groupId,
          strip: {
            dimmer: strip.dimmer,
            hue_shift_deg: strip.hueShiftDeg,
            saturation: strip.saturation,
            strobe_enabled: strip.strobeEnabled,
            strobe_hz: strip.strobeHz,
            mode: strip.mode,
          },
        }).catch(() => undefined);
      }
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },


  captureLiveSnapshotToScene: async (name, bank = null) => {
    const state = get();
    let seq = state.showState.scenes.length + 1;
    while (state.showState.scenes.some((s) => s.id === `sc_snap_${seq}`)) {
      seq += 1;
    }
    const sceneId = `sc_snap_${seq}`;
    const sceneName = name?.trim() || `Live Snapshot ${seq}`;

    // Gather active block refs or convert live layers into static elements
    const activeBlockRefs: string[] = [];
    for (const inst of state.activeScenes) {
      if (inst.release_t_sec !== null) continue;
      const sc = state.showState.scenes.find((s) => s.id === inst.scene_id);
      if (sc) {
        for (const br of sc.block_refs) {
          if (!activeBlockRefs.includes(br)) activeBlockRefs.push(br);
        }
      }
    }

    let blkSeq = state.showState.fx_library.length + 1;
    while (state.showState.fx_library.some((b) => b.id === `blk_snap_${blkSeq}`)) {
      blkSeq += 1;
    }
    const snapBlockId = `blk_snap_${blkSeq}`;
    const elementsFromLive: FxElementDef[] = [];

    for (const layer of state.liveLayers) {
      if (!layer.enabled || layer.alpha <= 0) continue;
      const spec = layer.trait_spec;
      const tg = layer.target && layer.target !== "all" ? layer.target : undefined;
      if (spec.trait_kind === "dimmer") {
        elementsFromLive.push({
          kind: "static_trait",
          trait: "dimmer",
          op: spec.op,
          ...(tg ? { target_group: tg } : {}),
          palette_ref: spec.palette_ref,
          value_start: spec.value_start,
          value_end: spec.value_end,
          order: layer.order_override,
        });
      } else if (spec.trait_kind === "color") {
        elementsFromLive.push({
          kind: "static_trait",
          trait: "color",
          op: spec.op,
          ...(tg ? { target_group: tg } : {}),
          palette_ref: spec.palette_ref,
          value_start: 0,
          value_end: 1,
          ...(spec.hex_start ? { hex_start: spec.hex_start } : {}),
          ...(spec.hex_end ? { hex_end: spec.hex_end } : {}),
          order: layer.order_override,
        });
      } else if (spec.trait_kind === "master_dimmer") {
        elementsFromLive.push({
          kind: "static_trait",
          trait: "master_dimmer",
          op: spec.op,
          ...(tg ? { target_group: tg } : {}),
          palette_ref: null,
          value_start: spec.value,
          value_end: spec.value,
          order: layer.order_override,
        });
      } else if (spec.trait_kind === "shutter") {
        const hz =
          spec.state.kind === "strobe_hz" || spec.state.kind === "random_strobe"
            ? spec.state.hz
            : null;
        elementsFromLive.push({
          kind: "static_trait",
          trait: "shutter",
          op: "ltp",
          ...(tg ? { target_group: tg } : {}),
          palette_ref: null,
          value_start: hz,
          value_end: hz,
          shutter_mode: spec.state.kind,
          order: layer.order_override,
        });
      }
    }

    if (elementsFromLive.length === 0 && activeBlockRefs.length === 0) {
      elementsFromLive.push({
        kind: "static_trait",
        trait: "dimmer",
        op: "htp",
        palette_ref: null,
        value_start: 1,
        value_end: 1,
        order: null,
      });
    }

    const addedBlocks: FxBlockDef[] = [];
    if (elementsFromLive.length > 0) {
      addedBlocks.push({
        id: snapBlockId,
        name: `${sceneName} Look`,
        target_group: "all",
        duration_beats: 4,
        loop_block: true,
        elements: elementsFromLive,
      });
      activeBlockRefs.push(snapBlockId);
    }

    const newScene: SceneDef = {
      id: sceneId,
      name: sceneName,
      bank: bank && bank.trim() ? bank.trim() : null,
      target_group: null,
      priority: 5,
      fade_in_sec: 0,
      fade_out_sec: 0,
      duration_value: 4,
      duration_unit: "beats",
      block_refs: activeBlockRefs,
    };

    if (isTauriEnvironment()) {
      for (const blk of addedBlocks) await get().upsertFxBlock(blk);
      await get().upsertScene(newScene);
      set({ selectedSceneId: sceneId, multiSelectedSceneIds: [sceneId] });
      return newScene;
    }

    const prevShow = structuredClone(state.showState);
    set({
      showState: {
        ...prevShow,
        fx_library: [...prevShow.fx_library, ...addedBlocks],
        scenes: [...prevShow.scenes, newScene],
      },
      selectedSceneId: sceneId,
      multiSelectedSceneIds: [sceneId],
      patchToast: `Captured ${sceneName}`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    return newScene;
  },


  setMappingOverlayMode: (mode) =>
    set({ mappingOverlayMode: mode, selectedMappingTarget: null }),


  setSelectedMappingTarget: (targetId) =>
    set({ selectedMappingTarget: targetId }),


  bindKeyToTarget: (targetId, key) => {
    const clean = key.trim();
    set((state) => {
      const nextKb = { ...state.keyBindings };
      const nextShowKb = { ...(state.showState.key_bindings ?? {}) };
      if (!clean) {
        delete nextKb[targetId];
        delete nextShowKb[targetId];
      } else {
        nextKb[targetId] = clean;
        nextShowKb[targetId] = clean;
      }
      return {
        keyBindings: nextKb,
        showState: {
          ...state.showState,
          key_bindings: nextShowKb,
        },
        selectedMappingTarget: null,
      };
    });
    if (isTauriEnvironment()) {
      void invoke("set_key_binding_command", {
        targetId,
        key: clean || null,
      }).catch(() => undefined);
    }
  },


  bindMidiToTarget: (targetId, midiLabel) =>
    set((state) => ({
      midiBindings: { ...state.midiBindings, [targetId]: midiLabel },
      selectedMappingTarget: null,
    })),


  applyCellSelectionPattern: (pattern, groupFilterId) => {
    const state = get();
    if (pattern === "none") {
      set({ selectedCellIndices: [] });
      return;
    }
    const total = state.compiledCells.length;
    if (total === 0) {
      set({ selectedCellIndices: [] });
      return;
    }
    const candidateIndices: number[] = [];
    const targetGrp =
      groupFilterId && groupFilterId !== "all"
        ? state.showState.groups.find((g) => g.id === groupFilterId) ?? null
        : null;
    if (targetGrp) {
      const allowedKeys = new Set<string>();
      for (const ref of targetGrp.targets) {
        const trimmed = ref.trim();
        const colonIdx = trimmed.indexOf(":");
        const fxId = colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx).trim();
        const fx = state.showState.patch.find((f) => f.id === fxId);
        if (!fx) continue;
        const detail = state.fixtureDetailsCache[fx.profile];
        const mode = detail?.expanded_modes.find((m) => m.name === fx.mode);
        const cellCount = mode?.cells.length ?? 1;
        for (const cIdx of expandTargetRange(trimmed, cellCount)) {
          allowedKeys.add(`${fxId}:${cIdx}`);
        }
      }
      state.compiledCells.forEach((c, idx) => {
        if (allowedKeys.has(`${c.fixture_id}:${c.cell_index}`)) {
          candidateIndices.push(idx);
        }
      });
    } else {
      for (let i = 0; i < total; i++) candidateIndices.push(i);
    }

    if (candidateIndices.length === 0) {
      set({ selectedCellIndices: [] });
      return;
    }

    let next: number[] = [];
    if (pattern === "all") {
      next = [...candidateIndices];
    } else if (pattern === "1/2") {
      next = candidateIndices.filter((_, pos) => pos % 2 === 0);
    } else if (pattern === "1/3") {
      next = candidateIndices.filter((_, pos) => pos % 3 === 0);
    } else if (pattern === "1/4") {
      next = candidateIndices.filter((_, pos) => pos % 4 === 0);
    } else if (pattern === "invert") {
      const curSet = new Set(state.selectedCellIndices);
      next = candidateIndices.filter((idx) => !curSet.has(idx));
    } else if (pattern === "shift_left" || pattern === "shift_right") {
      const curSet = new Set(
        state.selectedCellIndices.length > 0
          ? state.selectedCellIndices
          : [candidateIndices[0]],
      );
      const delta = pattern === "shift_right" ? 1 : -1;
      const len = candidateIndices.length;
      const shiftedPositions = new Set<number>();
      candidateIndices.forEach((cellIdx, pos) => {
        if (curSet.has(cellIdx)) {
          shiftedPositions.add(((pos + delta) % len + len) % len);
        }
      });
      next = candidateIndices.filter((_, pos) => shiftedPositions.has(pos));
    }

    set({ selectedCellIndices: next });
  },


  setSelectedCellIndices: (indices) => set({ selectedCellIndices: indices }),


  toggleCellSelection: (cellIndex, additive = false) =>
    set((state) => {
      const exists = state.selectedCellIndices.includes(cellIndex);
      if (!additive) {
        return {
          selectedCellIndices:
            exists && state.selectedCellIndices.length === 1 ? [] : [cellIndex],
        };
      }
      return {
        selectedCellIndices: exists
          ? state.selectedCellIndices.filter((i) => i !== cellIndex)
          : [...state.selectedCellIndices, cellIndex],
      };
    }),


  clearSelections: () =>
    set({
      selectedFixtureIds: [],
      selectedFixtureInstanceId: null,
      selectedCellIndices: [],
    }),


  setActiveGroupFilterId: (groupId) => set({ activeGroupFilterId: groupId }),


  setCanvasOrderRule: (rule) => set({ canvasOrderRule: rule }),


  setActiveShaderGizmoBlockId: (blockId) =>
    set({ activeShaderGizmoBlockId: blockId }),

  setDraggingSceneId: (sceneId) => set({ draggingSceneId: sceneId }),

  };
}
