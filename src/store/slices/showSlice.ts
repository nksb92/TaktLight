import { invoke } from "@tauri-apps/api/core";
import { reportError } from "../../lib/errorReporting";
import {
DMX_UNIVERSE_CHANNELS
} from "../../lib/frameDecoder";
import {
computeSimUsbDmxBindings,
synthesizeSimulationBuffer
} from "../simRuntime";
import { parseShowXmlLocally } from "../simXmlRead";
import { serializeShowXmlLocally } from "../simXmlWrite";
import {
compileCellsLocally,
createInitialState,
invokeSafe,
isTauriEnvironment,
loadRecentProjectsFromStorage,
pathDisplayName,
saveAutosaveEnabledToStorage,
saveRecentProjectsToStorage,
storeRuntimeRefs
} from "../storage";
import type {
GroupMixerStripState,
RecentProjectEntry,
ShowSnapshotDto,
StoreGet,
StoreSet,
TaktStoreState
} from "../types";

export function createShowSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<TaktStoreState, "applyShowSnapshot" | "loadShowSnapshot" | "loadRecentProjects" | "requestProjectAction" | "cancelUnsavedAction" | "confirmUnsavedAction" | "newProject" | "closeProject" | "openRecentProject" | "undoShow" | "redoShow" | "exportShowXml" | "importShowXml" | "setAutosaveEnabled" | "checkAutosaveRecovery" | "recoverAutosave" | "discardAutosave"> {
  return {
  applyShowSnapshot: (snapshot, options) => {
    set((state) => {
      const nextUniverses = snapshot.show.network_outputs.universes;
      const nextDmx: Record<number, Uint8Array> = {};
      for (const u of nextUniverses) {
        nextDmx[u.id] =
          state.dmxByUniverse[u.id] ?? new Uint8Array(DMX_UNIVERSE_CHANNELS);
      }
      const hasSelected =
        state.selectedSceneId !== null &&
        snapshot.show.scenes.some((s) => s.id === state.selectedSceneId);
      const nextSelectedSceneId = hasSelected
        ? state.selectedSceneId
        : (snapshot.show.scenes[0]?.id ?? null);
      const nextBanks = options?.replaceBanks ? [] : [...state.sceneBanks];
      for (const sc of snapshot.show.scenes) {
        const b = sc.bank?.trim();
        if (b && !nextBanks.includes(b)) {
          nextBanks.push(b);
        }
      }
      const nextBankColors = options?.replaceBanks
        ? { ...(snapshot.show.bank_colors ?? {}) }
        : snapshot.show.bank_colors !== undefined
          ? { ...snapshot.show.bank_colors }
          : state.bankColors;
      const nextBankEnergyTiers = options?.replaceBanks
        ? { ...(snapshot.show.bank_energy_tiers ?? {}) }
        : snapshot.show.bank_energy_tiers !== undefined
          ? { ...snapshot.show.bank_energy_tiers }
          : state.bankEnergyTiers;
      const nextColorBanks = options?.replaceBanks
        ? [...(snapshot.show.autopilot_color_banks ?? [])]
        : snapshot.show.autopilot_color_banks !== undefined
          ? [...snapshot.show.autopilot_color_banks]
          : state.autopilotColorBanks;
      const nextKeyBindings =
        snapshot.show.key_bindings && Object.keys(snapshot.show.key_bindings).length > 0
          ? { ...snapshot.show.key_bindings }
          : options?.replaceBanks
            ? { ...(snapshot.show.key_bindings ?? {}) }
            : state.keyBindings;
      const nextGroupMixerStrips: Record<string, GroupMixerStripState> = (() => {
        const raw = snapshot.show.group_mixer_strips;
        if (raw && Object.keys(raw).length > 0) {
          const mapped: Record<string, GroupMixerStripState> = {};
          for (const [grp, s] of Object.entries(raw)) {
            const validMode =
              s.mode === "full" ||
              s.mode === "exclusive_full" ||
              s.mode === "blackout"
                ? s.mode
                : "normal";
            mapped[grp] = {
              dimmer: s.dimmer,
              hueShiftDeg: s.hue_shift_deg,
              saturation: s.saturation,
              strobeEnabled: s.strobe_enabled,
              strobeHz: s.strobe_hz,
              mode: validMode,
              flashActive: false,
              exclusiveFlashActive: false,
            };
          }
          return mapped;
        }
        return options?.replaceBanks ? {} : state.groupMixerStrips;
      })();
      const nextRev = snapshot.revision;
      const markClean = Boolean(options?.markClean);
      const nextSavedRev = markClean ? nextRev : state.savedRevision;
      const nextIsDirty = markClean
        ? false
        : snapshot.is_dirty !== undefined
          ? snapshot.is_dirty
          : nextRev !== nextSavedRev;
      const nextMissingFixtures = snapshot.missing_fixtures ?? [];
      const shouldOpenMissingModal =
        nextMissingFixtures.length > 0
          ? options?.replaceBanks
            ? true
            : state.missingFixtureModalOpen
          : false;
      const nextFlashSceneIds: Record<string, boolean> = {};
      for (const sc of snapshot.show.scenes) {
        if (sc.flash_mode) nextFlashSceneIds[sc.id] = true;
      }
      return {
        showState: snapshot.show,
        flashSceneIds: nextFlashSceneIds,
        universes: nextUniverses,
        dmxByUniverse: nextDmx,
        compiledCells: snapshot.compiled_cells,
        canUndo: snapshot.can_undo,
        canRedo: snapshot.can_redo,
        rolloverEnabled: snapshot.rollover_enabled,
        patchToast: snapshot.toast ?? state.patchToast,
        crossProtocolWarning: snapshot.cross_protocol_warning,
        hasAutosaveRecovery:
          snapshot.has_autosave_recovery !== undefined
            ? snapshot.has_autosave_recovery
            : state.hasAutosaveRecovery,
        missingFixtures: nextMissingFixtures,
        missingFixtureModalOpen: shouldOpenMissingModal,
        projectLoadNonce: options?.replaceBanks
          ? state.projectLoadNonce + 1
          : state.projectLoadNonce,
        ...(options?.replaceBanks
          ? {
              activeScenes: [],
              selectedFixtureIds: [],
              selectedFixtureInstanceId: null,
              selectedCellIndices: [],
              focusedPatchUniverse: nextUniverses[0]?.id ?? 1,
              selectedUniverse: nextUniverses[0]?.id ?? 1,
            }
          : {}),
        selectedSceneId: nextSelectedSceneId,
        sceneBanks: nextBanks.length > 0 ? nextBanks : ["Bank 1"],
        bankColors: nextBankColors,
        bankEnergyTiers: nextBankEnergyTiers,
        autopilotColorBanks: nextColorBanks,
        keyBindings: nextKeyBindings,
        groupMixerStrips: nextGroupMixerStrips,
        showRevision: nextRev,
        savedRevision: nextSavedRev,
        isDirty: nextIsDirty,
      };
    });
    if (options?.replaceBanks && isTauriEnvironment()) {
      void get().loadFixtures();
    }
    const profiles = snapshot.show.patch.map((f) => f.profile);
    if (profiles.length > 0) {
      void get().ensureFixtureDetailsLoaded(profiles);
    }
  },


  loadShowSnapshot: async (options) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "get_show_snapshot",
        undefined,
        "Failed to load show snapshot",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) {
        get().applyShowSnapshot(snapshot, {
          markClean: options?.markClean ?? false,
          replaceBanks: options?.replaceBanks ?? false,
        });
      }
    }
  },


  loadRecentProjects: async () => {
    if (isTauriEnvironment()) {
      try {
        const paths = await invoke<string[]>("get_recent_projects_command");
        const entries: RecentProjectEntry[] = paths.map((p, idx) => ({
          path: p,
          name: pathDisplayName(p),
          openedAt: Date.now() - idx,
        }));
        set({ recentProjects: entries });
        saveRecentProjectsToStorage(entries);
      } catch {
        // Ignore if command unavailable in older mocks
      }
      return;
    }
    set({ recentProjects: loadRecentProjectsFromStorage() });
  },


  requestProjectAction: async (action) => {
    const state = get();
    const outputCloseGuard =
      state.outputEnabled &&
      (action.type === "close_window" || action.type === "close_project");
    if (state.isDirty || outputCloseGuard) {
      set({
        pendingUnsavedAction: action,
        closePromptOpen: true,
      });
      return;
    }
    set({ pendingUnsavedAction: action });
    await get().confirmUnsavedAction(false);
  },


  cancelUnsavedAction: () =>
    set({
      pendingUnsavedAction: null,
      closePromptOpen: false,
    }),


  confirmUnsavedAction: async (saveFirst) => {
    const action = get().pendingUnsavedAction;
    if (saveFirst) {
      const saved = await get().saveProjectToFile();
      if (!saved) {
        return false;
      }
    }
    set({
      pendingUnsavedAction: null,
      closePromptOpen: false,
    });
    if (!action) return true;

    switch (action.type) {
      case "new_project":
        await get().newProject();
        return true;
      case "close_project":
        await get().closeProject();
        return true;
      case "open_project": {
        try {
          const res = await get().openProjectFromFile();
          if (res === "unsupported" && typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("takt:open-file-fallback"));
          }
          return res === "opened";
        } catch (err) {
          reportError("Failed to open project", err, {
            notify: (msg) => set({ patchToast: msg }),
          });
          return false;
        }
      }
      case "import_bundle": {
        const res = await get().importShowBundle();
        return res !== null;
      }
      case "open_recent":
        if (action.path) {
          return await get().openRecentProject(action.path);
        }
        return false;
      case "close_window":
        if (isTauriEnvironment()) {
          try {
            const { getCurrentWindow } = await import("@tauri-apps/api/window");
            await getCurrentWindow().destroy();
          } catch {
            // Ignore outside full Tauri webview
          }
        }
        return true;
    }
  },


  newProject: async () => {
    storeRuntimeRefs.savedProjectFileHandle = null;
    if (isTauriEnvironment()) {
      const snapshot = await invoke<ShowSnapshotDto>("new_project_command");
      get().applyShowSnapshot(snapshot, { markClean: true, replaceBanks: true });
      set({
        currentProjectPath: null,
        selectedFixtureInstanceId: null,
        selectedFixtureIds: [],
        selectedCellIndices: [],
        selectedTimelineClip: null,
        selectedTimelineTransition: null,
        activeGroupFilterId: "all",
        parkedChannels: {},
        activeScenes: [],
        activeTimelineId: null,
        timelinePlaying: false,
        timelinePlayheadSec: 0,
      });
      return;
    }

    const preservedLayout = get().studioLayout;
    const preservedRecent = get().recentProjects;
    const fresh = createInitialState();
    set({
      ...fresh,
      studioLayout: preservedLayout,
      recentProjects: preservedRecent,
      currentProjectPath: null,
      patchToast: "Started new project",
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  closeProject: async () => {
    await get().newProject();
  },


  openRecentProject: async (path) => {
    if (isTauriEnvironment()) {
      try {
        const snapshot = await invoke<ShowSnapshotDto>(
          "open_project_path_command",
          { path },
        );
        storeRuntimeRefs.savedProjectFileHandle = null;
        get().applyShowSnapshot(snapshot, { markClean: true, replaceBanks: true });
        set({ currentProjectPath: path });
        await get().loadRecentProjects();
        await get().checkShowAudioFiles();
        return true;
      } catch (err) {
        reportError(`Failed to open "${pathDisplayName(path)}"`, err, {
          notify: (msg) => set({ patchToast: msg }),
        });
        return false;
      }
    }
    set({
      patchToast: `Cannot directly reopen "${pathDisplayName(path)}" in browser preview; use Open Project instead.`,
    });
    return false;
  },


  undoShow: async () => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "undo_command",
        undefined,
        "Undo failed",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    if (state._simUndo.length === 0) return;
    const entry = state._simUndo[state._simUndo.length - 1];
    const current = structuredClone(state.showState);
    const nextUndo = state._simUndo.slice(0, -1);
    const nextRedo = [
      ...state._simRedo,
      { show: current, coalesceKey: null },
    ];
    const nextIsDirty =
      state._savedShowJson !== null
        ? JSON.stringify(entry.show) !== state._savedShowJson
        : nextUndo.length > 0;
    set({
      showState: entry.show,
      universes: entry.show.network_outputs.universes,
      usbDmxBindings: computeSimUsbDmxBindings(
        entry.show.network_outputs.universes,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: compileCellsLocally(
        entry.show.patch,
        state.fixtureDetailsCache,
      ),
      patchToast: "Undid last change",
      _simUndo: nextUndo,
      _simRedo: nextRedo,
      showRevision: state.showRevision + 1,
      isDirty: nextIsDirty,
      canUndo: nextUndo.length > 0,
      canRedo: nextRedo.length > 0,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  redoShow: async () => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "redo_command",
        undefined,
        "Redo failed",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    if (state._simRedo.length === 0) return;
    const entry = state._simRedo[state._simRedo.length - 1];
    const current = structuredClone(state.showState);
    const nextRedo = state._simRedo.slice(0, -1);
    const nextUndo = [
      ...state._simUndo,
      { show: current, coalesceKey: null },
    ];
    const nextIsDirty =
      state._savedShowJson !== null
        ? JSON.stringify(entry.show) !== state._savedShowJson
        : true;
    set({
      showState: entry.show,
      universes: entry.show.network_outputs.universes,
      usbDmxBindings: computeSimUsbDmxBindings(
        entry.show.network_outputs.universes,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: compileCellsLocally(
        entry.show.patch,
        state.fixtureDetailsCache,
      ),
      patchToast: "Redid change",
      _simUndo: nextUndo,
      _simRedo: nextRedo,
      showRevision: state.showRevision + 1,
      isDirty: nextIsDirty,
      canUndo: nextUndo.length > 0,
      canRedo: nextRedo.length > 0,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  exportShowXml: async () => {
    if (isTauriEnvironment()) {
      return await invoke<string>("export_show_xml_command");
    }
    return serializeShowXmlLocally(get().showState);
  },


  importShowXml: async (xmlStr, fileHandle = null) => {
    if (isTauriEnvironment()) {
      const snapshot = await invoke<ShowSnapshotDto>("import_show_xml_command", {
        xmlStr,
      });
      storeRuntimeRefs.savedProjectFileHandle = fileHandle;
      get().applyShowSnapshot(snapshot, { markClean: true, replaceBanks: true });
      set({
        selectedFixtureInstanceId: null,
        selectedFixtureIds: [],
        selectedCellIndices: [],
        selectedTimelineClip: null,
        selectedTimelineTransition: null,
        activeGroupFilterId: "all",
        activeScenes: [],
        activeTimelineId: snapshot.show.timelines[0]?.id ?? null,
        timelinePlaying: false,
        timelinePlayheadSec: 0,
      });
      await get().checkShowAudioFiles();
      return;
    }

    const state = get();
    const imported = parseShowXmlLocally(xmlStr, state.fixtureDetailsCache);
    storeRuntimeRefs.savedProjectFileHandle = fileHandle;
    const nextRev = state.showRevision + 1;
    const nextBanks: string[] = [];
    for (const sc of imported.scenes) {
      const b = sc.bank?.trim();
      if (b && !nextBanks.includes(b)) {
        nextBanks.push(b);
      }
    }
    const importedGroupStrips: Record<string, GroupMixerStripState> = {};
    for (const [grp, s] of Object.entries(imported.group_mixer_strips ?? {})) {
      const validMode =
        s.mode === "full" ||
        s.mode === "exclusive_full" ||
        s.mode === "blackout"
          ? s.mode
          : "normal";
      importedGroupStrips[grp] = {
        dimmer: s.dimmer,
        hueShiftDeg: s.hue_shift_deg,
        saturation: s.saturation,
        strobeEnabled: s.strobe_enabled,
        strobeHz: s.strobe_hz,
        mode: validMode,
        flashActive: false,
        exclusiveFlashActive: false,
      };
    }
    const importedBpm =
      Number.isFinite(imported.bpm) && imported.bpm >= 20 && imported.bpm <= 300
        ? imported.bpm
        : 120;
    set({
      showState: imported,
      universes: imported.network_outputs.universes,
      usbDmxBindings: computeSimUsbDmxBindings(
        imported.network_outputs.universes,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: compileCellsLocally(
        imported.patch,
        state.fixtureDetailsCache,
      ),
      sceneBanks: nextBanks.length > 0 ? nextBanks : ["Bank 1"],
      bankColors: { ...(imported.bank_colors ?? {}) },
      bankEnergyTiers: { ...(imported.bank_energy_tiers ?? {}) },
      autopilotColorBanks: [...(imported.autopilot_color_banks ?? [])],
      keyBindings: { ...(imported.key_bindings ?? {}) },
      groupMixerStrips: importedGroupStrips,
      activeScenes: [],
      activeTimelineId: imported.timelines[0]?.id ?? null,
      timelinePlaying: false,
      timelinePlayheadSec: 0,
      liveBpm: importedBpm,
      selectedSceneId: imported.scenes[0]?.id ?? null,
      selectedFixtureInstanceId: null,
      selectedFixtureIds: [],
      selectedCellIndices: [],
      selectedTimelineClip: null,
      selectedTimelineTransition: null,
      activeGroupFilterId: "all",
      parkedChannels: {},
      projectLoadNonce: state.projectLoadNonce + 1,
      patchToast: "Imported .takt.xml show",
      showRevision: nextRev,
      savedRevision: nextRev,
      isDirty: false,
      _savedShowJson: JSON.stringify(imported),
      _simUndo: [],
      _simRedo: [],
      canUndo: false,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    await get().checkShowAudioFiles();
  },


  setAutosaveEnabled: async (enabled) => {
    saveAutosaveEnabledToStorage(enabled);
    set((state) => ({
      autosaveEnabled: enabled,
      hasAutosaveRecovery: enabled ? state.hasAutosaveRecovery : false,
    }));
    if (isTauriEnvironment()) {
      try {
        await invoke<boolean>("set_autosave_enabled_command", { enabled });
      } catch {
        // Ignore if unavailable
      }
    }
  },


  checkAutosaveRecovery: async () => {
    if (!isTauriEnvironment() || !get().autosaveEnabled) {
      set({ hasAutosaveRecovery: false });
      return;
    }
    try {
      const available = await invoke<boolean>("check_autosave_recovery_command");
      set({ hasAutosaveRecovery: Boolean(available) });
    } catch {
      // Ignore if unavailable
    }
  },


  recoverAutosave: async () => {
    if (!isTauriEnvironment()) {
      set({ hasAutosaveRecovery: false });
      return;
    }
    try {
      const snapshot = await invoke<ShowSnapshotDto>("recover_autosave_command");
      get().applyShowSnapshot(snapshot, { replaceBanks: true });
      set({ hasAutosaveRecovery: false });
      void get().checkShowAudioFiles();
    } catch (err) {
      set({
        patchToast: `Autosave recovery failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  },


  discardAutosave: async () => {
    set({ hasAutosaveRecovery: false });
    if (!isTauriEnvironment()) return;
    try {
      await invoke("discard_autosave_command");
    } catch {
      // Ignore if unavailable
    }
  },

  };
}
