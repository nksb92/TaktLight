import { invoke } from "@tauri-apps/api/core";
import { formatErrorMessage } from "../../lib/errorReporting";
import {
webSimGetCatalogFixtureDetail
} from "../../lib/fixtureCatalogLogic";
import {
DMX_UNIVERSE_CHANNELS
} from "../../lib/frameDecoder";
import {
createSimulatedRdmDevices,
sanitizeStageBounds,
validateRdmUid
} from "../../lib/movingHeadLogic";
import {
defaultCalibration,
FixtureInstance,
getFixtureFootprint,
GridPos,
planModeSwitchLocally,
previewPlacement,
ShowStateDto,
suggestFixtureRole
} from "../../lib/patchLogic";
import {
computeSimUsbDmxBindings,
synthesizeSimulationBuffer
} from "../simRuntime";
import {
compileCellsLocally,
invokeSafe,
isTauriEnvironment
} from "../storage";
import type {
EngineSnapshotDto,
ShowSnapshotDto,
StoreGet,
StoreSet,
TaktStoreState
} from "../types";

export function createPatchSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<TaktStoreState, "patchFixtures" | "moveFixturePatch" | "changeFixtureMode" | "batchUnpatchFixtures" | "batchUpdateFixtureRoles" | "batchUpdateFixtureCalibration" | "renameFixture" | "unpatchFixture" | "batchUpdateFixtureGridPos" | "updateFixtureGridPos" | "updateFixtureCalibration" | "updateFixtureStageBounds" | "updateFixtureRole" | "autoDetectFixtureRoles" | "setRolloverEnabled" | "markUniverseReviewed" | "configureUniverse" | "resolveSplitFixtures" | "selectFixtureInstance" | "setFocusedPatchUniverse" | "rdmDiscover" | "rdmSetDmxAddress" | "rdmSetPersonality" | "rdmSetIdentify"> {
  return {
  patchFixtures: async (
    profileId,
    modeName,
    namePrefix,
    count,
    universe,
    address,
  ) => {
    const rolloverSplit = get().rolloverEnabled;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "patch_fixtures_command",
        {
          profileId,
          modeName,
          namePrefix,
          count,
          universe,
          address,
          rolloverSplit,
        },
        "Failed to patch fixture",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) {
        get().applyShowSnapshot(snapshot);
      }
      return;
    }

    const state = get();
    let detail = state.fixtureDetailsCache[profileId] ?? null;
    let nextDetailsCache = state.fixtureDetailsCache;
    if (!detail) {
      const catDetail = webSimGetCatalogFixtureDetail(profileId);
      if (catDetail) {
        detail = catDetail;
        nextDetailsCache = {
          ...state.fixtureDetailsCache,
          [profileId]: catDetail,
        };
      }
    }
    const modeInfo = detail?.expanded_modes.find((m) => m.name === modeName);
    const channelCount = modeInfo?.channel_count ?? 1;

    const prevShow = structuredClone(state.showState);
    const workingPatch = [...prevShow.patch];
    const workingUnis = [...prevShow.network_outputs.universes];
    let curUni = universe;
    let curAddr = address;
    let seq = state._simNextSeq;
    let toast: string | null = null;
    let crossWarn = false;
    let lastAddedId: string | null = null;

    for (let i = 0; i < count; i++) {
      const name = count === 1 ? namePrefix.trim() : `${namePrefix.trim()} ${i + 1}`;
      const outcome = previewPlacement(
        workingPatch,
        workingUnis,
        name,
        curUni,
        curAddr,
        channelCount,
        rolloverSplit,
      );
      for (const u of outcome.autoCreateUniverses) {
        if (!workingUnis.some((e) => e.id === u.id)) workingUnis.push(u);
      }
      workingUnis.sort((a, b) => a.id - b.id);
      if (outcome.crossProtocolWarning) crossWarn = true;
      if (i === 0) toast = outcome.toastMessage;

      const idx = workingPatch.length;
      const summary =
        state.fixtureSummaries.find((s) => s.id === profileId) ??
        detail?.summary;
      const isMultiCell = (summary?.pixel_count ?? 1) > 1;
      const inst: FixtureInstance = {
        id: `fx_${String(seq++).padStart(3, "0")}`,
        profile: profileId,
        mode: modeName,
        name,
        universe: outcome.universe,
        address: outcome.address,
        channel_count: channelCount,
        grid_pos: isMultiCell
          ? {
              x: Math.min(0.82, 0.24 + (Math.floor(idx / 6) % 2) * 0.5),
              y: Math.min(0.88, 0.14 + (idx % 6) * 0.14),
              rotation: 0,
              scale_x: 0.28,
              scale_y: 0.05,
            }
          : {
              x: Math.min(0.86, 0.22 + (Math.floor(idx / 6) % 3) * 0.28),
              y: Math.min(0.88, 0.15 + (idx % 6) * 0.14),
              rotation: 0,
              scale_x: 0.3,
              scale_y: 0.05,
            },
        calibration: defaultCalibration(),
      };
      lastAddedId = inst.id;
      workingPatch.push(inst);
      const fp = getFixtureFootprint(inst);
      const endU = fp.tail ? fp.tail.universe : fp.head.universe;
      const endA = fp.tail ? fp.tail.endAddress : fp.head.endAddress;
      if (endA >= 512) {
        curUni = endU + 1;
        curAddr = 1;
      } else {
        curUni = endU;
        curAddr = endA + 1;
      }
    }

    if (count > 1 && toast) {
      toast = `Patched ${count} fixtures starting at U${workingPatch[workingPatch.length - count].universe}.${String(workingPatch[workingPatch.length - count].address).padStart(3, "0")}`;
    }

    const nextShow: ShowStateDto = {
      ...prevShow,
      network_outputs: { ...prevShow.network_outputs, universes: workingUnis },
      patch: workingPatch,
    };
    const nextCells = compileCellsLocally(
      nextShow.patch,
      nextDetailsCache,
    );
    set({
      showState: nextShow,
      fixtureDetailsCache: nextDetailsCache,
      universes: workingUnis,
      usbDmxBindings: computeSimUsbDmxBindings(
        workingUnis,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: nextCells,
      patchToast: toast,
      crossProtocolWarning: crossWarn,
      selectedFixtureInstanceId: lastAddedId ?? state.selectedFixtureInstanceId,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      _simNextSeq: seq,
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  moveFixturePatch: async (fixtureId, universe, address) => {
    const rolloverSplit = get().rolloverEnabled;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "move_fixture_patch_command",
        { fixtureId, universe, address, rolloverSplit },
        "Failed to move fixture patch",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const fx = prevShow.patch.find((f) => f.id === fixtureId);
    if (!fx) return;

    const outcome = previewPlacement(
      prevShow.patch,
      prevShow.network_outputs.universes,
      fx.name,
      universe,
      address,
      fx.channel_count,
      rolloverSplit,
      fixtureId,
    );
    const nextUnis = [...prevShow.network_outputs.universes];
    for (const u of outcome.autoCreateUniverses) {
      if (!nextUnis.some((e) => e.id === u.id)) nextUnis.push(u);
    }
    nextUnis.sort((a, b) => a.id - b.id);

    const nextPatch = prevShow.patch.map((f) =>
      f.id === fixtureId
        ? { ...f, universe: outcome.universe, address: outcome.address }
        : f,
    );
    const nextShow: ShowStateDto = {
      ...prevShow,
      network_outputs: { ...prevShow.network_outputs, universes: nextUnis },
      patch: nextPatch,
    };
    set({
      showState: nextShow,
      universes: nextUnis,
      usbDmxBindings: computeSimUsbDmxBindings(
        nextUnis,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: compileCellsLocally(nextPatch, state.fixtureDetailsCache),
      patchToast: outcome.toastMessage,
      crossProtocolWarning: outcome.crossProtocolWarning,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  changeFixtureMode: async (
    fixtureId,
    mode,
    strategy = "strict",
    rolloverSplit,
  ) => {
    const effectiveRollover = rolloverSplit ?? get().rolloverEnabled;
    if (isTauriEnvironment()) {
      try {
        const snapshot = await invoke<ShowSnapshotDto>(
          "change_fixture_mode_command",
          {
            fixtureId,
            mode,
            strategy,
            rolloverSplit: effectiveRollover,
          },
        );
        get().applyShowSnapshot(snapshot);
        return { ok: true };
      } catch (err) {
        const msg = formatErrorMessage(err);
        if (strategy !== "strict") {
          set({ patchToast: msg });
        }
        return { ok: false, error: msg };
      }
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const fx = prevShow.patch.find((f) => f.id === fixtureId);
    if (!fx) {
      return { ok: false, error: `fixture '${fixtureId}' not found` };
    }
    const detail =
      state.fixtureDetailsCache[fx.profile] ??
      webSimGetCatalogFixtureDetail(fx.profile);
    const modeInfo = detail?.expanded_modes.find((m) => m.name === mode);
    if (!modeInfo) {
      return {
        ok: false,
        error: `mode '${mode}' not found on '${fx.profile}'`,
      };
    }
    if (fx.mode === mode && fx.channel_count === modeInfo.channel_count) {
      return { ok: true };
    }

    const outcome = planModeSwitchLocally(
      prevShow.patch,
      prevShow.network_outputs.universes,
      fixtureId,
      modeInfo.channel_count,
      strategy,
      effectiveRollover,
    );
    if (!outcome) {
      return { ok: false, error: `fixture '${fixtureId}' not found` };
    }
    if (outcome.kind === "conflict") {
      const names = outcome.conflict.collidingFixtures
        .map(
          (c) =>
            `${c.name} (U${c.universe}.${String(c.address).padStart(3, "0")})`,
        )
        .join(", ");
      const msg =
        outcome.conflict.overflowsUniverseBoundary &&
        outcome.conflict.collidingFixtures.length === 0
          ? `Mode '${mode}' (${modeInfo.channel_count}ch) overflows Universe ${fx.universe} channel 512`
          : `Mode '${mode}' (${modeInfo.channel_count}ch) collides with ${names}`;
      return { ok: false, error: msg };
    }

    const { plan } = outcome;
    const nextUnis = [...prevShow.network_outputs.universes];
    for (const u of plan.autoCreateUniverses) {
      if (!nextUnis.some((e) => e.id === u.id)) nextUnis.push(u);
    }
    nextUnis.sort((a, b) => a.id - b.id);

    const shiftedById = new Map(plan.shiftedFixtures.map((s) => [s.id, s]));
    const nextPatch = prevShow.patch.map((f) => {
      if (f.id === fixtureId) {
        return {
          ...f,
          mode,
          channel_count: modeInfo.channel_count,
          universe: plan.targetUniverse,
          address: plan.targetAddress,
        };
      }
      const shifted = shiftedById.get(f.id);
      if (shifted) {
        return {
          ...f,
          universe: shifted.afterUniverse,
          address: shifted.afterAddress,
        };
      }
      return f;
    });

    const nextDetailsCache = detail
      ? { ...state.fixtureDetailsCache, [fx.profile]: detail }
      : state.fixtureDetailsCache;
    const nextShow: ShowStateDto = {
      ...prevShow,
      network_outputs: { ...prevShow.network_outputs, universes: nextUnis },
      patch: nextPatch,
    };
    const toast =
      plan.shiftedFixtures.length > 0
        ? `Switched ${fx.name} to ${mode} (${modeInfo.channel_count}ch) and shifted ${plan.shiftedFixtures.length} following fixture(s)`
        : plan.targetUniverse !== fx.universe ||
            plan.targetAddress !== fx.address
          ? `Switched ${fx.name} to ${mode} (${modeInfo.channel_count}ch) and moved to U${plan.targetUniverse}.${String(plan.targetAddress).padStart(3, "0")}`
          : `Switched ${fx.name} to ${mode} (${modeInfo.channel_count}ch)`;

    set({
      showState: nextShow,
      fixtureDetailsCache: nextDetailsCache,
      universes: nextUnis,
      usbDmxBindings: computeSimUsbDmxBindings(
        nextUnis,
        state.usbDmxDevices,
        state.preferredUsbDmxSerial,
        state.preferredUsbDmxPort,
        state.outputEnabled,
      ),
      compiledCells: compileCellsLocally(nextPatch, nextDetailsCache),
      patchToast: toast,
      crossProtocolWarning: plan.crossProtocolWarning,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    return { ok: true };
  },


  batchUnpatchFixtures: async (fixtureIds) => {
    const uniqueIds = Array.from(new Set(fixtureIds));
    if (uniqueIds.length === 0) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "batch_unpatch_fixtures_command",
        { fixtureIds: uniqueIds },
        "Failed to unpatch fixtures",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const idSet = new Set(uniqueIds);
    const prevShow = structuredClone(state.showState);
    const nextPatch = prevShow.patch.filter((f) => !idSet.has(f.id));
    const removedCount = prevShow.patch.length - nextPatch.length;
    if (removedCount === 0) return;
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    set({
      showState: nextShow,
      compiledCells: compileCellsLocally(nextPatch, state.fixtureDetailsCache),
      selectedFixtureInstanceId:
        state.selectedFixtureInstanceId &&
        idSet.has(state.selectedFixtureInstanceId)
          ? (nextPatch[0]?.id ?? null)
          : state.selectedFixtureInstanceId,
      patchToast: `Unpatched ${removedCount} fixture(s)`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  batchUpdateFixtureRoles: async (fixtureIds, role) => {
    const uniqueIds = Array.from(new Set(fixtureIds));
    if (uniqueIds.length === 0) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "batch_update_fixture_roles_command",
        { fixtureIds: uniqueIds, role },
        "Failed to update fixture categories",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const idSet = new Set(uniqueIds);
    const prevShow = structuredClone(state.showState);
    let changed = 0;
    const nextPatch = prevShow.patch.map((f) => {
      if (!idSet.has(f.id) || (f.role ?? null) === role) return f;
      changed += 1;
      return { ...f, role };
    });
    if (changed === 0) return;
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    set({
      showState: nextShow,
      patchToast: role
        ? `Set Auto-Pilot category to ${role} on ${changed} fixture(s)`
        : `Cleared Auto-Pilot category on ${changed} fixture(s)`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
  },


  batchUpdateFixtureCalibration: async (fixtureIds, calibration) => {
    const uniqueIds = Array.from(new Set(fixtureIds));
    if (uniqueIds.length === 0) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "batch_update_fixture_calibration_command",
        { fixtureIds: uniqueIds, calibration },
        "Failed to update fixture calibration",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const idSet = new Set(uniqueIds);
    const prevShow = structuredClone(state.showState);
    let changed = 0;
    const nextPatch = prevShow.patch.map((f) => {
      if (!idSet.has(f.id)) return f;
      changed += 1;
      return { ...f, calibration };
    });
    if (changed === 0) return;
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    set({
      showState: nextShow,
      patchToast: `Updated calibration on ${changed} fixture(s)`,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  renameFixture: async (fixtureId, name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "rename_fixture_command",
        { fixtureId, name: trimmed },
        "Rename fixture failed",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    if (!prevShow.patch.some((f) => f.id === fixtureId)) return;
    const nextShow: ShowStateDto = {
      ...prevShow,
      patch: prevShow.patch.map((f) =>
        f.id === fixtureId ? { ...f, name: trimmed } : f,
      ),
    };
    const nextRev = state.showRevision + 1;
    set({
      showRevision: nextRev,
      showState: nextShow,
      compiledCells: compileCellsLocally(nextShow.patch, state.fixtureDetailsCache),
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }].slice(-200),
      _simRedo: [],
      canUndo: true,
      canRedo: false,
      isDirty: true,
      patchToast: `Renamed fixture to ${trimmed}`,
    });
  },


  unpatchFixture: async (fixtureId) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "unpatch_fixture_command",
        { fixtureId },
        "Failed to unpatch fixture",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const removed = prevShow.patch.find((f) => f.id === fixtureId);
    if (!removed) return;
    const nextPatch = prevShow.patch.filter((f) => f.id !== fixtureId);
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    set({
      showState: nextShow,
      compiledCells: compileCellsLocally(nextPatch, state.fixtureDetailsCache),
      patchToast: `Removed ${removed.name} from patch`,
      selectedFixtureInstanceId:
        state.selectedFixtureInstanceId === fixtureId
          ? null
          : state.selectedFixtureInstanceId,
      _simUndo: [...state._simUndo, { show: prevShow, coalesceKey: null }],
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  batchUpdateFixtureGridPos: async (updates) => {
    if (updates.length === 0) return;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "batch_update_fixture_grid_pos_command",
        { updates },
        "Failed to arrange fixtures on 2D stage",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const map = new Map<string, GridPos>(updates);
    const nextPatch = prevShow.patch.map((f) => {
      const pos = map.get(f.id);
      return pos ? { ...f, grid_pos: pos } : f;
    });
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];

    set({
      showState: nextShow,
      compiledCells: compileCellsLocally(nextPatch, state.fixtureDetailsCache),
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
      patchToast: "Arranged fixtures on 2D stage",
    });
  },


  updateFixtureGridPos: async (fixtureId, gridPos, coalesceKey) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "update_fixture_grid_pos_command",
        { fixtureId, gridPos, coalesceKey: coalesceKey ?? null },
        "Failed to update fixture position",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const nextPatch = prevShow.patch.map((f) =>
      f.id === fixtureId ? { ...f, grid_pos: gridPos } : f,
    );
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const top = state._simUndo[state._simUndo.length - 1];
    const nextUndo =
      coalesceKey && top && top.coalesceKey === coalesceKey
        ? state._simUndo
        : [...state._simUndo, { show: prevShow, coalesceKey: coalesceKey ?? null }];

    set({
      showState: nextShow,
      compiledCells: compileCellsLocally(nextPatch, state.fixtureDetailsCache),
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
    });
  },


  updateFixtureCalibration: async (fixtureId, calibration, coalesceKey) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "update_fixture_calibration_command",
        { fixtureId, calibration, coalesceKey: coalesceKey ?? null },
        "Failed to update fixture calibration",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const nextPatch = prevShow.patch.map((f) =>
      f.id === fixtureId ? { ...f, calibration } : f,
    );
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const top = state._simUndo[state._simUndo.length - 1];
    const nextUndo =
      coalesceKey && top && top.coalesceKey === coalesceKey
        ? state._simUndo
        : [...state._simUndo, { show: prevShow, coalesceKey: coalesceKey ?? null }];

    set({
      showState: nextShow,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
    });
  },


  updateFixtureStageBounds: async (fixtureId, stageBounds, coalesceKey) => {
    const sanitized = sanitizeStageBounds(stageBounds);
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "update_fixture_stage_bounds_command",
        { fixtureId, stageBounds: sanitized, coalesceKey: coalesceKey ?? null },
        "Failed to update fixture stage bounds",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const nextPatch = prevShow.patch.map((f) =>
      f.id === fixtureId ? { ...f, stage_bounds: sanitized } : f,
    );
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const top = state._simUndo[state._simUndo.length - 1];
    const nextUndo =
      coalesceKey && top && top.coalesceKey === coalesceKey
        ? state._simUndo
        : [...state._simUndo, { show: prevShow, coalesceKey: coalesceKey ?? null }];

    set({
      showState: nextShow,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  updateFixtureRole: async (fixtureId, role) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "update_fixture_role_command",
        { fixtureId, role },
        "Failed to update fixture category",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const existing = state.showState.patch.find((f) => f.id === fixtureId);
    if (!existing || (existing.role ?? null) === role) return;
    const prevShow = structuredClone(state.showState);
    const nextPatch = prevShow.patch.map((f) => {
      if (f.id !== fixtureId) return f;
      if (role) return { ...f, role };
      const { role: _omit, ...rest } = f;
      return rest;
    });
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    set({
      showState: nextShow,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
      patchToast: role
        ? `Set Auto-Pilot category to ${role}`
        : "Cleared Auto-Pilot category (Global)",
    });
  },


  autoDetectFixtureRoles: async (overwriteExisting) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "auto_detect_fixture_roles_command",
        { overwriteExisting: overwriteExisting ?? null },
        "Failed to auto-detect fixture categories",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const hasUnassigned = prevShow.patch.some((f) => !f.role);
    const overwrite = overwriteExisting ?? !hasUnassigned;
    let changed = 0;
    const nextPatch = prevShow.patch.map((fx) => {
      if (!overwrite && fx.role) return fx;
      const summary = state.fixtureSummaries.find((s) => s.id === fx.profile);
      const detail = state.fixtureDetailsCache[fx.profile];
      const categories = detail?.summary.categories ?? summary?.categories ?? [];
      const expanded = detail?.expanded_modes.find((m) => m.name === fx.mode);
      const modeSummary = summary?.modes.find((m) => m.name === fx.mode);
      const cellCount =
        expanded?.cells.length ?? modeSummary?.cell_count ?? summary?.pixel_count ?? 1;
      const hasShutter =
        expanded?.channels.some(
          (c) =>
            typeof c.role === "object" &&
            c.role !== null &&
            "ShutterStrobe" in c.role,
        ) ?? false;
      const hasColor =
        expanded?.channels.some(
          (c) =>
            typeof c.role === "object" &&
            c.role !== null &&
            ("ColorIntensity" in c.role || "WheelSlot" in c.role),
        ) ?? false;
      const suggested = suggestFixtureRole(
        categories,
        cellCount,
        hasShutter,
        hasColor,
      );
      if ((fx.role ?? null) === suggested) return fx;
      changed += 1;
      if (suggested) return { ...fx, role: suggested };
      const { role: _omit, ...rest } = fx;
      return rest;
    });

    if (changed === 0) {
      set({
        patchToast: "All fixture categories already match detected profiles",
      });
      return;
    }
    const nextShow: ShowStateDto = { ...prevShow, patch: nextPatch };
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    set({
      showState: nextShow,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
      patchToast: `Auto-detected Auto-Pilot categories for ${changed} fixture(s)`,
    });
  },


  setRolloverEnabled: async (enabled) => {
    set({ rolloverEnabled: enabled });
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "set_rollover_enabled_command",
        { enabled },
        "Failed to update rollover setting",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
    }
  },


  markUniverseReviewed: async (universeId) => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "mark_universe_reviewed_command",
        { universeId },
        "Failed to mark universe reviewed",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }
    set((state) => {
      const nextUnis = state.showState.network_outputs.universes.map((u) =>
        u.id === universeId ? { ...u, review_output: false } : u,
      );
      return {
        universes: nextUnis,
        showState: {
          ...state.showState,
          network_outputs: {
            ...state.showState.network_outputs,
            universes: nextUnis,
          },
        },
      };
    });
  },


  configureUniverse: async (config) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "configure_universe_command",
        { config },
        `Failed to configure Universe ${config.id}`,
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyShowSnapshot(snap);
      }
      return;
    }
    const state = get();
    const prevShow = state.showState;
    const exists = prevShow.network_outputs.universes.some(
      (u) => u.id === config.id,
    );
    const nextUnis = exists
      ? prevShow.network_outputs.universes.map((u) =>
          u.id === config.id ? config : u,
        )
      : [...prevShow.network_outputs.universes, config].sort(
          (a, b) => a.id - b.id,
        );
    const nextShow: ShowStateDto = {
      ...prevShow,
      network_outputs: {
        ...prevShow.network_outputs,
        universes: nextUnis,
      },
    };
    const nextDmx: Record<number, Uint8Array> = { ...state.dmxByUniverse };
    if (!nextDmx[config.id]) {
      nextDmx[config.id] = new Uint8Array(DMX_UNIVERSE_CHANNELS);
    }
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    const nextUsbBindings = computeSimUsbDmxBindings(
      nextUnis,
      state.usbDmxDevices,
      state.preferredUsbDmxSerial,
      state.preferredUsbDmxPort,
      state.outputEnabled,
    );
    set({
      showState: nextShow,
      universes: nextUnis,
      usbDmxBindings: nextUsbBindings,
      dmxByUniverse: nextDmx,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
      patchToast: `Configured Universe ${config.id}`,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  resolveSplitFixtures: async () => {
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<ShowSnapshotDto>(
        "resolve_split_fixtures_command",
        undefined,
        "Failed to resolve split fixtures",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) get().applyShowSnapshot(snapshot);
      return;
    }

    const state = get();
    const prevShow = structuredClone(state.showState);
    const workingPatch = structuredClone(prevShow.patch);
    const workingUnis = [...prevShow.network_outputs.universes];
    let movedCount = 0;

    for (let i = 0; i < workingPatch.length; i++) {
      const fx = workingPatch[i];
      if (fx.address + fx.channel_count - 1 <= 512) continue;

      const outcome = previewPlacement(
        workingPatch,
        workingUnis,
        fx.name,
        fx.universe,
        fx.address,
        fx.channel_count,
        false,
        fx.id,
      );
      for (const u of outcome.autoCreateUniverses) {
        if (!workingUnis.some((existing) => existing.id === u.id)) {
          workingUnis.push(u);
        }
      }
      workingUnis.sort((a, b) => a.id - b.id);
      workingPatch[i] = {
        ...fx,
        universe: outcome.universe,
        address: outcome.address,
      };
      movedCount += 1;
    }

    if (movedCount === 0) return;

    const nextShow: ShowStateDto = {
      ...prevShow,
      network_outputs: { ...prevShow.network_outputs, universes: workingUnis },
      patch: workingPatch,
    };
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    set({
      showState: nextShow,
      universes: workingUnis,
      compiledCells: compileCellsLocally(
        nextShow.patch,
        state.fixtureDetailsCache,
      ),
      patchToast: `Moved ${movedCount} split fixture(s) to valid addresses`,
      crossProtocolWarning: false,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: true,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  selectFixtureInstance: (id) => set({ selectedFixtureInstanceId: id }),


  setFocusedPatchUniverse: (universeId) => {
    const nextUni = Math.max(1, universeId);
    set({ focusedPatchUniverse: nextUni, selectedUniverseId: nextUni });
  },


  rdmDiscover: async (options) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "rdm_discover_command",
        {
          net: options?.net ?? null,
          addresses: options?.addresses ?? null,
          targetIp: options?.targetIp ?? null,
        },
        "Failed to send Art-Net RDM discovery",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      set({ patchToast: "Art-Net RDM discovery requested (ArtTodRequest)" });
      return;
    }
    const existing = get().discoveredRdmDevices;
    set({
      discoveredRdmDevices:
        existing.length > 0 ? existing : createSimulatedRdmDevices(),
      patchToast: "Discovered 2 simulated RDM responders",
    });
  },


  rdmSetDmxAddress: async (uid, dmxAddress) => {
    const addr = Math.max(1, Math.min(512, Math.round(dmxAddress)));
    if (!validateRdmUid(uid)) {
      set({ patchToast: `Invalid RDM UID: ${uid}` });
      return;
    }
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "rdm_set_dmx_address_command",
        { uid, dmxAddress: addr },
        "Failed to set RDM DMX address",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => ({
      discoveredRdmDevices: s.discoveredRdmDevices.map((d) =>
        d.uid === uid ? { ...d, dmx_start_address: addr } : d,
      ),
      patchToast: `RDM ${uid} DMX address set to ${addr}`,
    }));
  },


  rdmSetPersonality: async (uid, personality) => {
    const pers = Math.max(1, Math.round(personality));
    if (!validateRdmUid(uid)) {
      set({ patchToast: `Invalid RDM UID: ${uid}` });
      return;
    }
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "rdm_set_personality_command",
        { uid, personality: pers },
        "Failed to set RDM personality",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => ({
      discoveredRdmDevices: s.discoveredRdmDevices.map((d) => {
        if (d.uid !== uid) return d;
        const pInfo = d.personalities.find((p) => p.index === pers);
        return {
          ...d,
          current_personality: pers,
          dmx_footprint: pInfo?.footprint ?? d.dmx_footprint,
        };
      }),
      patchToast: `RDM ${uid} personality set to #${pers}`,
    }));
  },


  rdmSetIdentify: async (uid, identify) => {
    if (!validateRdmUid(uid)) {
      set({ patchToast: `Invalid RDM UID: ${uid}` });
      return;
    }
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "rdm_set_identify_command",
        { uid, identify },
        "Failed to toggle RDM identify",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => ({
      discoveredRdmDevices: s.discoveredRdmDevices.map((d) =>
        d.uid === uid ? { ...d, identify_active: identify } : d,
      ),
    }));
  },

  };
}
