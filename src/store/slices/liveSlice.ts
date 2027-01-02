import { invoke } from "@tauri-apps/api/core";
import {
  clampPriority,
  computeSimBeatAt,
  computeSimBeatPhase,
  DEFAULT_AUTOPILOT_BANK,
  type LiveFaderDef,
  syncSimBeatPhase,
} from "../../lib/liveControlLogic";
import {
type ActiveSceneInstance,
type BeatClockAnchor,
computeBeatAt,
computeSceneAlphaAt
} from "../../lib/mixerLogic";
import {
synthesizeSimulationBuffer
} from "../simRuntime";
import {
invokeSafe,
isTauriEnvironment,
storeRuntimeRefs
} from "../storage";
import type {
EngineSnapshotDto,
StoreGet,
StoreSet,
TaktStoreState
} from "../types";

export function createLiveSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<TaktStoreState, "setLivePositionOverride" | "clearLivePositionOverride" | "setLiveBeamOverride" | "clearLiveBeamOverride" | "setCalibrationPreview" | "setAimHighlight" | "setLiveLayers" | "triggerScene" | "releaseScene" | "releaseAllScenes" | "setLiveBpm" | "tapTempo" | "setTapSyncMode" | "syncTap" | "setSpeedMultiplier" | "setSpeedFrozen" | "setFlashStrobe" | "setGroupDimmerOverride" | "setLiveFader" | "upsertLiveFader" | "deleteLiveFader" | "reorderLiveFaders" | "setLiveFadeOverride" | "setQuickColorOverride" | "setFohShowLock" | "setIdentifiedFixture"> {
  return {
  setLivePositionOverride: async (target, pan, tilt, extras) => {
    const t = target.trim() || "all";
    const p = Math.max(0, Math.min(1, pan));
    const ti = Math.max(0, Math.min(1, tilt));
    const prev = get().livePositionOverrides[t];
    const panFan =
      extras?.pan_fan !== undefined
        ? Math.max(-1, Math.min(1, extras.pan_fan))
        : (prev?.pan_fan ?? 0);
    const tiltFan =
      extras?.tilt_fan !== undefined
        ? Math.max(-1, Math.min(1, extras.tilt_fan))
        : (prev?.tilt_fan ?? 0);
    const rawOv =
      extras?.fixture_overrides !== undefined
        ? extras.fixture_overrides
        : (prev?.fixture_overrides ?? {});
    const cleanOv: Record<string, { pan: number; tilt: number }> = {};
    for (const [fid, ov] of Object.entries(rawOv)) {
      const k = fid.trim();
      if (k && ov && Number.isFinite(ov.pan) && Number.isFinite(ov.tilt)) {
        cleanOv[k] = {
          pan: Math.max(0, Math.min(1, ov.pan)),
          tilt: Math.max(0, Math.min(1, ov.tilt)),
        };
      }
    }
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_live_position_override_command",
        {
          target: t,
          pan: p,
          tilt: ti,
          panFan,
          tiltFan,
          fixtureOverrides: cleanOv,
        },
        "Failed to set live XY position",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => ({
      livePositionOverrides: {
        ...s.livePositionOverrides,
        [t]: {
          pan: p,
          tilt: ti,
          ...(Math.abs(panFan) > 1e-6 ? { pan_fan: panFan } : {}),
          ...(Math.abs(tiltFan) > 1e-6 ? { tilt_fan: tiltFan } : {}),
          ...(Object.keys(cleanOv).length > 0
            ? { fixture_overrides: cleanOv }
            : {}),
        },
      },
    }));
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  clearLivePositionOverride: async (target) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "clear_live_position_override_command",
        { target: target ?? null },
        "Failed to clear live XY position",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => {
      if (!target) return { livePositionOverrides: {} };
      const next = { ...s.livePositionOverrides };
      delete next[target];
      return { livePositionOverrides: next };
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  setLiveBeamOverride: async (target, beam) => {
    const t = target.trim() || "all";
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_live_beam_override_command",
        { target: t, beam },
        "Failed to set live beam override",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => ({
      liveBeamOverrides: {
        ...s.liveBeamOverrides,
        [t]: { ...(s.liveBeamOverrides[t] ?? {}), ...beam },
      },
    }));
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  clearLiveBeamOverride: async (target) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "clear_live_beam_override_command",
        { target: target ?? null },
        "Failed to clear live beam override",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((s) => {
      if (!target) return { liveBeamOverrides: {} };
      const next = { ...s.liveBeamOverrides };
      delete next[target];
      return { liveBeamOverrides: next };
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  setCalibrationPreview: async (preview) => {
    const normalized =
      preview && preview.fixture_ids.length > 0
        ? {
            fixture_ids: preview.fixture_ids
              .map((id) => id.trim())
              .filter((id) => id.length > 0),
            pan: Math.max(0, Math.min(1, preview.pan)),
            tilt: Math.max(0, Math.min(1, preview.tilt)),
            mirrored_pan_fixture_ids: (
              preview.mirrored_pan_fixture_ids ?? []
            )
              .map((id) => id.trim())
              .filter((id) => id.length > 0),
          }
        : null;
    const finalPreview =
      normalized && normalized.fixture_ids.length > 0 ? normalized : null;
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_calibration_preview_command",
        { preview: finalPreview },
        "Failed to update Moving Head calibration preview",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set({ calibrationPreview: finalPreview });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  setAimHighlight: async (highlight) => {
    const focused = highlight?.focused_fixture_id?.trim() ?? "";
    const finalHighlight =
      highlight && focused
        ? {
            focused_fixture_id: focused,
            group_fixture_ids: (highlight.group_fixture_ids ?? [])
              .map((id) => id.trim())
              .filter((id) => id.length > 0),
            dim_others: highlight.dim_others ?? true,
          }
        : null;
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_aim_highlight_command",
        { highlight: finalHighlight },
        "Failed to update Moving Head aiming highlight",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set({ aimHighlight: finalHighlight });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  setLiveLayers: async (layers) => {
    set({ liveLayers: layers });
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_live_layers_command",
        { layers },
        "Failed to update live control layers",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },


  triggerScene: async (sceneId, tSec) => {
    const stateBefore = get();
    const targetScene = stateBefore.showState.scenes.find((s) => s.id === sceneId);
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "trigger_scene_command",
        { sceneId, tSec: tSec ?? null },
        "Failed to trigger scene",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyEngineSnapshot(snap);
        if (targetScene?.timeline_ref) {
          await get().setTimelineTransport(targetScene.timeline_ref, true, 0, tSec);
        }
      }
      return;
    }
    const state = get();
    const scene = state.showState.scenes.find((s) => s.id === sceneId);
    if (!scene) return;
    const tNow = tSec ?? state.telemetry.tSec;
    const normBank = scene.bank?.trim() ? scene.bank.trim() : null;
    if (state.autopilotStatus.enabled && !state.autopilotStatus.paused_by_manual) {
      const activeProf = (state.showState.energy_profiles ?? []).find(
        (p) => p.id === state.autopilotStatus.active_profile_id,
      );
      const targetBank = activeProf?.target_bank?.trim() || DEFAULT_AUTOPILOT_BANK;
      if (normBank && normBank === targetBank) {
        set({
          autopilotStatus: {
            ...state.autopilotStatus,
            paused_by_manual: true,
          },
        });
      }
    }
    const isStackable = Boolean(normBank && state.stackableBanks[normBank]);
    const newPrio = clampPriority(scene.priority);

    let releasedTimelineRef: string | null = null;
    const remaining = state.activeScenes
      .filter((inst) => {
        const a = computeSceneAlphaAt(inst, tNow);
        return !(inst.release_t_sec !== null && a <= 1e-6);
      })
      .filter((inst) => inst.scene_id !== sceneId)
      .map((inst) => {
        const prevScene = state.showState.scenes.find((s) => s.id === inst.scene_id);
        const instPrio = clampPriority(inst.priority ?? prevScene?.priority);
        if (
          normBank &&
          !isStackable &&
          inst.bank === normBank &&
          inst.release_t_sec === null &&
          instPrio === newPrio
        ) {
          if (prevScene?.timeline_ref) {
            releasedTimelineRef = prevScene.timeline_ref;
          }
          return {
            ...inst,
            release_start_alpha: computeSceneAlphaAt(inst, tNow),
            release_t_sec: tNow,
          };
        }
        return inst;
      });

    const seq = state._simSceneSeq;
    const triggerBeat = computeBeatAt(state._simBeatClock, tNow);
    const fadeOv = state.liveFadeOverrideSec;
    const nextInst: ActiveSceneInstance = {
      scene_id: scene.id,
      bank: normBank,
      priority: newPrio,
      trigger_t_sec: tNow,
      trigger_beat: triggerBeat,
      trigger_order: seq,
      fade_in_sec: Math.max(0, fadeOv !== null ? fadeOv : scene.fade_in_sec),
      fade_out_sec: Math.max(0, fadeOv !== null ? fadeOv : scene.fade_out_sec),
      release_t_sec: null,
      release_start_alpha: 1,
    };

    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (scene.timeline_ref) {
      set({
        activeScenes: [...remaining, nextInst],
        _simSceneSeq: seq + 1,
        activeTimelineId: scene.timeline_ref,
        timelinePlaying: true,
        timelinePlayheadSec: 0,
        timelinePlayheadAnchorMs: nowMs,
        _simTimelineAnchorTSec: tNow,
      });
    } else if (releasedTimelineRef && state.activeTimelineId === releasedTimelineRef) {
      set({
        activeScenes: [...remaining, nextInst],
        _simSceneSeq: seq + 1,
        timelinePlaying: false,
        timelinePlayheadAnchorMs: nowMs,
      });
    } else {
      set({
        activeScenes: [...remaining, nextInst],
        _simSceneSeq: seq + 1,
      });
    }
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  releaseScene: async (sceneId, tSec) => {
    const targetScene = get().showState.scenes.find((s) => s.id === sceneId);
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "release_scene_command",
        { sceneId, tSec: tSec ?? null },
        "Failed to release scene",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyEngineSnapshot(snap);
        if (targetScene?.timeline_ref && get().activeTimelineId === targetScene.timeline_ref) {
          await get().setTimelineTransport(targetScene.timeline_ref, false, undefined, tSec);
        }
      }
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const updated = state.activeScenes
      .map((inst) =>
        inst.scene_id === sceneId && inst.release_t_sec === null
          ? {
              ...inst,
              release_start_alpha: computeSceneAlphaAt(inst, tNow),
              release_t_sec: tNow,
            }
          : inst,
      )
      .filter(
        (inst) =>
          !(inst.release_t_sec !== null && computeSceneAlphaAt(inst, tNow) <= 1e-6),
      );
    const stopTl = Boolean(
      targetScene?.timeline_ref && state.activeTimelineId === targetScene.timeline_ref,
    );
    set({
      activeScenes: updated,
      ...(stopTl ? { timelinePlaying: false } : {}),
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  releaseAllScenes: async (tSec) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "release_all_scenes_command",
        { tSec: tSec ?? null },
        "Failed to release scenes",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyEngineSnapshot(snap);
        if (get().timelinePlaying) {
          await get().setTimelineTransport(get().activeTimelineId, false, undefined, tSec);
        }
      }
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const updated = state.activeScenes
      .map((inst) =>
        inst.release_t_sec === null
          ? {
              ...inst,
              release_start_alpha: computeSceneAlphaAt(inst, tNow),
              release_t_sec: tNow,
            }
          : inst,
      )
      .filter(
        (inst) =>
          !(inst.release_t_sec !== null && computeSceneAlphaAt(inst, tNow) <= 1e-6),
      );
    set({ activeScenes: updated, timelinePlaying: false });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  setLiveBpm: async (bpm, tSec) => {
    const clampedBpm = Number.isNaN(bpm)
      ? 120
      : Math.max(20, Math.min(300, bpm));
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_live_bpm_command",
        { bpm: clampedBpm, tSec: tSec ?? null },
        "Failed to set live BPM",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const nextAnchor: BeatClockAnchor = {
      bpm: clampedBpm,
      t_anchor_sec: tNow,
      beat_anchor: computeBeatAt(state._simBeatClock, tNow),
    };
    const nowPerf =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const curEff = state.speedFrozen
      ? 0
      : state.liveBpm * Math.max(0, state.speedMultiplier);
    const curBeatPerf =
      state.beatAnchorValue +
      Math.max(0, (nowPerf - state.beatAnchorPerfMs) / 1000) * (curEff / 60);
    set({
      liveBpm: clampedBpm,
      _simBeatClock: nextAnchor,
      beatAnchorValue: curBeatPerf,
      beatAnchorPerfMs: nowPerf,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  tapTempo: async (tSec) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "tap_tempo_command",
        { tSec: tSec ?? null },
        "Tap tempo failed",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    if (state.tapSyncMode === "sync_tap") {
      await get().syncTap(tSec);
      return;
    }
    const tNow = tSec ?? Date.now() / 1000;
    const prev = state._simTapHistory;
    const last = prev[prev.length - 1];
    const baseHistory =
      last !== undefined && (Math.abs(tNow - last) > 3 || tNow < last)
        ? []
        : prev;
    const nextHistory = [...baseHistory, tNow].slice(-8);
    set({ _simTapHistory: nextHistory });
    if (nextHistory.length >= 2) {
      const span = nextHistory[nextHistory.length - 1] - nextHistory[0];
      const intervals = nextHistory.length - 1;
      if (span > 1e-4) {
        await get().setLiveBpm((60 * intervals) / span, tNow);
      }
    }
  },


  setTapSyncMode: async (mode) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_tap_sync_mode_command",
        { mode },
        "Failed to switch tap sync mode",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set({ tapSyncMode: mode, _simTapHistory: [] });
  },


  syncTap: async (tSec) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "sync_tap_command",
        { tSec: tSec ?? null },
        "Sync tap failed",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const synced = syncSimBeatPhase(
      {
        ...state._simBeatClock,
        speed_multiplier: state.speedMultiplier,
        frozen: state.speedFrozen,
      },
      tNow,
    );
    const { beatPhase, beatIndex } = computeSimBeatPhase(synced, tNow);
    const nowPerf =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    set({
      _simBeatClock: {
        bpm: synced.bpm,
        t_anchor_sec: synced.t_anchor_sec,
        beat_anchor: synced.beat_anchor,
      },
      beatPhase,
      beatIndex,
      beatAnchorValue: synced.beat_anchor,
      beatAnchorPerfMs: nowPerf,
    });
  },


  setSpeedMultiplier: async (multiplier, tSec) => {
    const clamped = Number.isNaN(multiplier)
      ? 1
      : Math.max(0, Math.min(8, multiplier));
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_speed_multiplier_command",
        { multiplier: clamped, tSec: tSec ?? null },
        "Failed to set speed multiplier",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const curBeat = computeSimBeatAt(
      {
        ...state._simBeatClock,
        speed_multiplier: state.speedMultiplier,
        frozen: state.speedFrozen,
      },
      tNow,
    );
    const nowPerf =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const curEff = state.speedFrozen
      ? 0
      : state.liveBpm * Math.max(0, state.speedMultiplier);
    const curBeatPerf =
      state.beatAnchorValue +
      Math.max(0, (nowPerf - state.beatAnchorPerfMs) / 1000) * (curEff / 60);
    set({
      speedMultiplier: clamped,
      speedFrozen: clamped > 0 ? false : state.speedFrozen,
      _simBeatClock: {
        bpm: state.liveBpm,
        t_anchor_sec: tNow,
        beat_anchor: curBeat,
      },
      beatAnchorValue: curBeatPerf,
      beatAnchorPerfMs: nowPerf,
    });
  },


  setSpeedFrozen: async (frozen, tSec) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_speed_frozen_command",
        { frozen, tSec: tSec ?? null },
        "Failed to toggle speed freeze",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const curBeat = computeSimBeatAt(
      {
        ...state._simBeatClock,
        speed_multiplier: state.speedMultiplier,
        frozen: state.speedFrozen,
      },
      tNow,
    );
    const nowPerf =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const curEff = state.speedFrozen
      ? 0
      : state.liveBpm * Math.max(0, state.speedMultiplier);
    const curBeatPerf =
      state.beatAnchorValue +
      Math.max(0, (nowPerf - state.beatAnchorPerfMs) / 1000) * (curEff / 60);
    set({
      speedFrozen: frozen,
      _simBeatClock: {
        bpm: state.liveBpm,
        t_anchor_sec: tNow,
        beat_anchor: curBeat,
      },
      beatAnchorValue: curBeatPerf,
      beatAnchorPerfMs: nowPerf,
    });
  },


  setFlashStrobe: async (active) => {
    const seq = ++storeRuntimeRefs.flashStrobeRequestSeq;
    set({ flashStrobeActive: active });
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_flash_strobe_command",
        { active },
        "Failed to toggle flash strobe",
        (msg) => set({ patchToast: msg }),
      );
      if (snap && seq === storeRuntimeRefs.flashStrobeRequestSeq) {
        get().applyEngineSnapshot(snap);
      }
    }
  },


  setGroupDimmerOverride: async (groupId, value) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_group_dimmer_override_command",
        { groupId, value },
        "Failed to update group dimmer override",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => {
      const next = { ...state.groupDimmerOverrides };
      if (value === null || Number.isNaN(value)) {
        delete next[groupId];
      } else {
        next[groupId] = Math.max(0, Math.min(1, value));
      }
      return { groupDimmerOverrides: next };
    });
  },


  setLiveFader: async (faderId, value, tSec) => {
    const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_live_fader_command",
        { faderId, value: clamped, tSec: tSec ?? null },
        "Failed to update live fader",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => {
      const fader = (state.showState.live_faders ?? []).find((f) => f.id === faderId);
      const isGroup = fader?.source.kind === "group_dimmer";
      const next = { ...state.liveFaderValues };
      if (!isGroup && clamped <= 1e-4) {
        delete next[faderId];
      } else {
        next[faderId] = clamped;
      }
      return { liveFaderValues: next };
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  upsertLiveFader: async (fader: LiveFaderDef) => {
    const normalized: LiveFaderDef = {
      ...fader,
      id: fader.id.trim(),
      name: fader.name.trim() || fader.id.trim(),
      priority: clampPriority(fader.priority),
      color: fader.color?.trim() ? fader.color.trim() : null,
    };
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<import("../types").ShowSnapshotDto>(
        "upsert_live_fader_command",
        { fader: normalized },
        "Failed to save live fader",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => {
      const prevFaders = state.showState.live_faders ?? [];
      const nextFaders = prevFaders.some((f) => f.id === normalized.id)
        ? prevFaders.map((f) => (f.id === normalized.id ? normalized : f))
        : [...prevFaders, normalized];
      const nextShow = { ...state.showState, live_faders: nextFaders };
      return {
        showState: nextShow,
        _simUndo: [...state._simUndo, { show: state.showState, coalesceKey: null }],
        _simRedo: [],
        canUndo: true,
        canRedo: false,
        showRevision: state.showRevision + 1,
        isDirty: true,
      };
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  deleteLiveFader: async (faderId) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<import("../types").ShowSnapshotDto>(
        "delete_live_fader_command",
        { faderId },
        "Failed to delete live fader",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => {
      const nextFaders = (state.showState.live_faders ?? []).filter(
        (f) => f.id !== faderId,
      );
      const nextTabs = (state.showState.live_tabs ?? []).map((tab) => ({
        ...tab,
        items: tab.items.filter(
          (it) => !((it.kind ?? "scene") === "fader" && it.fader_id === faderId),
        ),
      }));
      const nextVals = { ...state.liveFaderValues };
      delete nextVals[faderId];
      const nextShow = {
        ...state.showState,
        live_faders: nextFaders,
        live_tabs: nextTabs,
      };
      return {
        showState: nextShow,
        liveFaderValues: nextVals,
        _simUndo: [...state._simUndo, { show: state.showState, coalesceKey: null }],
        _simRedo: [],
        canUndo: true,
        canRedo: false,
        showRevision: state.showRevision + 1,
        isDirty: true,
      };
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  reorderLiveFaders: async (orderedIds) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<import("../types").ShowSnapshotDto>(
        "reorder_live_faders_command",
        { orderedIds },
        "Failed to reorder live faders",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => {
      const prevFaders = state.showState.live_faders ?? [];
      const ordered: LiveFaderDef[] = [];
      for (const id of orderedIds) {
        const found = prevFaders.find((f) => f.id === id);
        if (found && !ordered.some((f) => f.id === found.id)) {
          ordered.push(found);
        }
      }
      for (const f of prevFaders) {
        if (!ordered.some((item) => item.id === f.id)) {
          ordered.push(f);
        }
      }
      const nextShow = { ...state.showState, live_faders: ordered };
      return {
        showState: nextShow,
        _simUndo: [...state._simUndo, { show: state.showState, coalesceKey: null }],
        _simRedo: [],
        canUndo: true,
        canRedo: false,
        showRevision: state.showRevision + 1,
        isDirty: true,
      };
    });
  },


  setLiveFadeOverride: async (fadeSec) => {
    const normalized =
      fadeSec !== null && Number.isFinite(fadeSec)
        ? Math.max(0, Math.min(30, fadeSec))
        : null;
    set({ liveFadeOverrideSec: normalized });
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_live_fade_override_command",
        { fadeSec: normalized },
        "Failed to update Live Fade override",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
    }
  },


  setQuickColorOverride: async (hex) => {
    const normalized = hex && hex.trim() ? hex.trim().toUpperCase() : null;
    set({ quickColorOverrideHex: normalized });
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_quick_color_override_command",
        { hex: normalized },
        "Failed to update Live Quick Color",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  setFohShowLock: (locked) => {
    set((state) => ({
      fohShowLock: locked,
      ...(locked ? { activeTab: "live" as const } : {}),
      patchToast: locked
        ? "FOH Show Lock enabled (Live-only mode)"
        : state.fohShowLock
          ? "FOH Show Lock disabled"
          : state.patchToast,
    }));
  },


  setIdentifiedFixture: async (fixtureId) => {
    const next = fixtureId?.trim() ? fixtureId.trim() : null;
    set({ identifiedFixtureId: next });
    if (isTauriEnvironment()) {
      try {
        const snapshot = await invoke<EngineSnapshotDto>(
          "set_identified_fixture_command",
          { fixtureId: next },
        );
        get().applyEngineSnapshot(snapshot);
      } catch {
        // Ignore if unavailable
      }
      return;
    }
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },

  };
}
