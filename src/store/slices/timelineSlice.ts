import { invoke } from "@tauri-apps/api/core";
import {
  getDecodedAudioAsset,
  reanalyzeAudioClip,
} from "../../lib/audioEngine";
import {
buildFallbackTrackEnergyAnalysis,
detectAutoZonesFallback,
generateAutoTimelineFallback,
syncAutoMarkersWithZones,
} from "../../lib/autoTimelineLogic";
import { reportError } from "../../lib/errorReporting";
import {
createDefaultEnergyProfile
} from "../../lib/liveControlLogic";
import {
analyzeSyntheticTimelineAudio,
type AudioAnalysisResult,
type AutoTimelineReport,
type AutoTimelineSettingsDef,
type AutoZoneDef,
DEFAULT_AUTO_TIMELINE_SETTINGS,
type SceneDef,
type SectionVocabulary,
type TempoPointDef,
type TimelineDef,
type TrackEnergyAnalysis
} from "../../lib/mixerLogic";
import {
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
EngineSnapshotDto,
ShowSnapshotDto,
StoreGet,
StoreSet,
TaktStoreState
} from "../types";

export function createTimelineSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<TaktStoreState, "upsertTimeline" | "deleteTimeline" | "setTimelineTransport" | "setLatencyOffsetMs" | "analyzeTimelineAudio" | "setClipAudioAnalysis" | "createTimelineSceneInBank" | "convertSceneToTimeline" | "setSelectedTimelineClip" | "setSelectedTimelineTransition" | "setTimelineTimeUnit" | "setTimelineSensitivity" | "setTimelineShowTransients" | "setTimelineAutomationDrawerOpen" | "setTimelineAutoPanelOpen" | "setTimelineAutomationTarget" | "setTimelineProjectTransients" | "setTimelineShowBeats" | "setTimelineShowKicks" | "setTimelineShowSnares" | "setTimelineShowEnergyOverlay" | "analyzeTrackEnergy" | "detectAutoZones" | "updateAutoZones" | "updateAutoTimelineSettings" | "applyBeatGridCorrection" | "generateAutoTimeline"> {
  return {
  upsertTimeline: async (timeline, coalesceKey) => {
    if (isTauriEnvironment()) {
      // Optimistically apply timeline update immediately to eliminate drag/trim/fade drop flicker
      set((state) => {
        const exists = state.showState.timelines.some((t) => t.id === timeline.id);
        const nextTimelines = exists
          ? state.showState.timelines.map((t) => (t.id === timeline.id ? timeline : t))
          : [...state.showState.timelines, timeline];
        return {
          showState: { ...state.showState, timelines: nextTimelines },
          isDirty: true,
        };
      });
      const snap = await invokeSafe<ShowSnapshotDto>(
        "upsert_timeline_command",
        { timeline, coalesceKey: coalesceKey ?? null },
        "Failed to update timeline",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const exists = prevShow.timelines.some((t) => t.id === timeline.id);
    const nextTimelines = exists
      ? prevShow.timelines.map((t) => (t.id === timeline.id ? timeline : t))
      : [...prevShow.timelines, timeline];
    const nextShow: ShowStateDto = { ...prevShow, timelines: nextTimelines };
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


  deleteTimeline: async (id) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "delete_timeline_command",
        { id },
        "Failed to delete timeline",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    const state = get();
    const prevShow = structuredClone(state.showState);
    const nextTimelines = prevShow.timelines.filter((t) => t.id !== id);
    const nextUndo = [...state._simUndo, { show: prevShow, coalesceKey: null }];
    set({
      showState: { ...prevShow, timelines: nextTimelines },
      activeTimelineId: state.activeTimelineId === id ? null : state.activeTimelineId,
      timelinePlaying: state.activeTimelineId === id ? false : state.timelinePlaying,
      _simUndo: nextUndo,
      _simRedo: [],
      showRevision: state.showRevision + 1,
      isDirty: true,
      canUndo: nextUndo.length > 0,
      canRedo: false,
    });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  setTimelineTransport: async (timelineId, playing, playheadSec, tSec) => {
    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_timeline_transport_command",
        {
          timelineId,
          playing,
          playheadSec: playheadSec ?? null,
          tSec: tSec ?? null,
        },
        "Failed to update timeline transport",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        get().applyEngineSnapshot(snap);
        set({ timelinePlayheadAnchorMs: nowMs });
      }
      return;
    }
    const state = get();
    const tNow = tSec ?? state.telemetry.tSec;
    const normId = timelineId && timelineId.trim() ? timelineId.trim() : null;
    if (!normId) {
      set({
        activeTimelineId: null,
        timelinePlaying: false,
        timelinePlayheadSec: 0,
        timelinePlayheadAnchorMs: nowMs,
        _simTimelineAnchorTSec: tNow,
      });
    } else {
      const currentEffectiveHead = state.timelinePlaying
        ? state.timelinePlayheadSec +
          Math.max(0, (nowMs - state.timelinePlayheadAnchorMs) / 1000)
        : state.timelinePlayheadSec;
      const nextHead =
        playheadSec !== undefined && !Number.isNaN(playheadSec)
          ? Math.max(0, playheadSec)
          : currentEffectiveHead;
      set({
        activeTimelineId: normId,
        timelinePlaying: playing,
        timelinePlayheadSec: nextHead,
        timelinePlayheadAnchorMs: nowMs,
        _simTimelineAnchorTSec: tNow,
      });
    }
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  setLatencyOffsetMs: async (offsetMs) => {
    const clamped = Number.isNaN(offsetMs)
      ? 0
      : Math.max(-500, Math.min(500, offsetMs));
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_latency_offset_ms_command",
        { offsetMs: clamped },
        "Failed to set latency offset",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set({ latencyOffsetMs: clamped });
    get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
  },


  analyzeTimelineAudio: async (
    timelineId,
    wavPath,
    bpmHint,
    durationSec,
    sensitivity,
  ) => {
    const tl = get().showState.timelines.find((t) => t.id === timelineId);
    const sens = Math.max(
      0,
      Math.min(1, sensitivity ?? tl?.audio_track?.transient_sensitivity ?? 0.65),
    );
    const bpm = bpmHint ?? tl?.tempo_map[0]?.bpm ?? get().showState.bpm ?? 120;
    const dur = durationSec ?? tl?.duration_sec ?? 16;

    const result = isTauriEnvironment()
      ? await invoke<AudioAnalysisResult>("analyze_audio_command", {
          wavPath: wavPath ?? null,
          syntheticBpm: bpm,
          syntheticDurationSec: dur,
          transientSensitivity: sens,
        })
      : analyzeSyntheticTimelineAudio({
          bpm,
          durationSec: dur,
          gridOffsetSec: tl?.grid_offset_sec ?? 0.12,
          sensitivity: sens,
        });

    set((state) => ({
      audioAnalysisByTimeline: {
        ...state.audioAnalysisByTimeline,
        [timelineId]: result,
      },
    }));
    return result;
  },


  setClipAudioAnalysis: (clipKey, result, timelineId) => {
    set((state) => ({
      audioAnalysisByClipKey: {
        ...state.audioAnalysisByClipKey,
        [clipKey]: result,
      },
      ...(timelineId
        ? {
            audioAnalysisByTimeline: {
              ...state.audioAnalysisByTimeline,
              [timelineId]: result,
            },
          }
        : {}),
    }));
  },


  createTimelineSceneInBank: async (bank, customName) => {
    const state = get();
    const normBank = bank && bank.trim() ? bank.trim() : null;
    if (normBank && !state.sceneBanks.includes(normBank)) {
      set({ sceneBanks: [...state.sceneBanks, normBank] });
    }
    const defaults = normBank
      ? (state.bankDefaultFades[normBank] ?? { fadeInSec: 0, fadeOutSec: 0 })
      : { fadeInSec: 0, fadeOutSec: 0 };

    let seq = state.showState.timelines.length + 1;
    while (
      state.showState.timelines.some((t) => t.id === `tl_show_${seq}`) ||
      state.showState.scenes.some((s) => s.id === `sc_tl_${seq}`)
    ) {
      seq += 1;
    }
    const timelineId = `tl_show_${seq}`;
    const sceneId = `sc_tl_${seq}`;
    const tlName = customName?.trim() || `Timeline ${seq}`;

    const newTimeline: TimelineDef = {
      id: timelineId,
      name: tlName,
      duration_sec: 32,
      grid_offset_sec: 0,
      tempo_map: [{ at_sec: 0, bpm: state.showState.bpm || 120 }],
      audio_track: null,
      loop_timeline: false,
      tracks: [
        {
          id: "trk_1",
          name: "Track 1",
          track_type: "untyped",
          target_group: "all",
          clips: [],
        },
      ],
    };

    const newScene: SceneDef = {
      id: sceneId,
      name: tlName,
      bank: normBank,
      target_group: null,
      priority: normBank ? 10 : 25,
      fade_in_sec: defaults.fadeInSec,
      fade_out_sec: defaults.fadeOutSec,
      duration_value: 32,
      duration_unit: "seconds",
      block_refs: [],
      timeline_ref: timelineId,
    };

    await get().upsertTimeline(newTimeline);
    await get().upsertScene(newScene);
    await get().setTimelineTransport(timelineId, false, 0);
    set({
      selectedSceneId: sceneId,
      multiSelectedSceneIds: [sceneId],
      studioSubMode: "builder",
    });
    return newScene;
  },


  convertSceneToTimeline: async (sceneId) => {
    const state = get();
    const scene = state.showState.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    if (scene.timeline_ref) {
      await get().setTimelineTransport(scene.timeline_ref, false, 0);
      set({ studioSubMode: "builder" });
      return scene.timeline_ref;
    }

    let seq = state.showState.timelines.length + 1;
    while (state.showState.timelines.some((t) => t.id === `tl_show_${seq}`)) {
      seq += 1;
    }
    const timelineId = `tl_show_${seq}`;
    const newTimeline: TimelineDef = {
      id: timelineId,
      name: scene.name,
      duration_sec: 32,
      grid_offset_sec: 0,
      tempo_map: [{ at_sec: 0, bpm: state.showState.bpm || 120 }],
      audio_track: null,
      loop_timeline: false,
      tracks: [
        {
          id: "trk_1",
          name: "Track 1",
          track_type: "untyped",
          target_group: "all",
          clips: [],
        },
      ],
    };

    await get().upsertTimeline(newTimeline);
    await get().upsertScene({
      ...scene,
      block_refs: [],
      timeline_ref: timelineId,
    });
    await get().setTimelineTransport(timelineId, false, 0);
    set({
      selectedSceneId: scene.id,
      multiSelectedSceneIds: [scene.id],
      studioSubMode: "builder",
    });
    return timelineId;
  },


  setSelectedTimelineClip: (clip) =>
    set({
      selectedTimelineClip: clip,
      ...(clip ? { selectedTimelineTransition: null } : {}),
    }),

  setSelectedTimelineTransition: (transition) =>
    set({
      selectedTimelineTransition: transition,
      ...(transition ? { selectedTimelineClip: null } : {}),
    }),

  setTimelineTimeUnit: (unit) => set({ timelineTimeUnit: unit }),

  setTimelineSensitivity: (sens) =>
    set({ timelineSensitivity: Math.max(0, Math.min(1, sens)) }),

  setTimelineShowTransients: (enabled) =>
    set({ timelineShowTransients: enabled }),

  setTimelineAutomationDrawerOpen: (open) =>
    set({ timelineAutomationDrawerOpen: open }),

  setTimelineAutoPanelOpen: (open) =>
    set({ timelineAutoPanelOpen: open }),

  setTimelineAutomationTarget: (target) =>
    set({ timelineAutomationTarget: target }),

  setTimelineProjectTransients: (enabled) =>
    set({ timelineProjectTransients: enabled }),

  setTimelineShowBeats: (enabled) => set({ timelineShowBeats: enabled }),

  setTimelineShowKicks: (enabled) => set({ timelineShowKicks: enabled }),

  setTimelineShowSnares: (enabled) => set({ timelineShowSnares: enabled }),

  setTimelineShowEnergyOverlay: (enabled) =>
    set({ timelineShowEnergyOverlay: enabled }),


  analyzeTrackEnergy: async (timelineId, explicitAudioKey) => {
    const state = get();
    const tl = state.showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return null;

    // Resolve target music clip (selected music clip or first audio clip on a Music track)
    let resolvedKey = explicitAudioKey ?? null;
    let clipDuration = tl.duration_sec;
    if (!resolvedKey && state.selectedTimelineClip) {
      const selTrk = tl.tracks.find((t) => t.id === state.selectedTimelineClip?.trackId);
      const selClip = selTrk?.clips[state.selectedTimelineClip.clipIndex];
      if (selClip?.audio_file) {
        resolvedKey = selClip.audio_file;
        clipDuration = selClip.duration_sec;
      }
    }
    if (!resolvedKey) {
      for (const tr of tl.tracks) {
        if ((tr.track_type ?? "untyped") === "music") {
          const c = tr.clips.find((cl) => Boolean(cl.audio_file));
          if (c?.audio_file) {
            resolvedKey = c.audio_file;
            clipDuration = c.duration_sec;
            break;
          }
        }
      }
    }
    if (!resolvedKey) return null;

    set({ autoTimelineBusy: true });
    try {
      const sens = state.timelineSensitivity ?? 0.65;
      let result: TrackEnergyAnalysis;
      if (isTauriEnvironment()) {
        const asset = getDecodedAudioAsset(resolvedKey);
        if (asset) {
          const rawBytes = new Uint8Array(
            asset.monoPcm.buffer,
            asset.monoPcm.byteOffset,
            asset.monoPcm.byteLength,
          );
          result = await invoke<TrackEnergyAnalysis>(
            "analyze_track_energy_command",
            rawBytes,
            {
              headers: {
                "x-sample-rate": String(asset.sampleRate),
                "x-transient-sensitivity": String(sens),
              },
            },
          );
        } else {
          // Persisted `audio_file` path on disk: decode directly via Rust symphonia (#26)
          result = await invoke<TrackEnergyAnalysis>(
            "analyze_track_energy_file_command",
            {
              path: resolvedKey,
              transientSensitivity: sens,
            },
          );
        }
      } else {
        const existing =
          state.audioAnalysisByClipKey[resolvedKey] ??
          state.audioAnalysisByTimeline[timelineId];
        const bpm = tl.tempo_map[0]?.bpm ?? state.showState.bpm ?? 120;
        result = buildFallbackTrackEnergyAnalysis(
          existing,
          resolvedKey,
          clipDuration,
          bpm,
        );
      }
      set((s) => ({
        trackEnergyByTimeline: {
          ...s.trackEnergyByTimeline,
          [timelineId]: result,
        },
        autoTimelineBusy: false,
      }));
      // Also synchronize transient markers & Beat Grid BPM/downbeat in one unified pass
      const localTransientRes = reanalyzeAudioClip(resolvedKey, sens);
      if (localTransientRes) {
        get().setClipAudioAnalysis(resolvedKey, localTransientRes, timelineId);
      }
      if (result.estimated_bpm > 0) {
        let clipStartSec = 0;
        const freshTl = get().showState.timelines.find((t) => t.id === timelineId);
        if (freshTl) {
          for (const tr of freshTl.tracks) {
            const c = tr.clips.find((cl) => cl.audio_file === resolvedKey);
            if (c) {
              clipStartSec = c.start_sec;
              break;
            }
          }
          const syncedBpm = Math.max(
            20,
            Math.min(300, Math.round(result.estimated_bpm)),
          );
          const syncedOffset = Number(
            Math.max(0, clipStartSec + (result.grid_offset_sec ?? 0)).toFixed(3),
          );
          await get().applyBeatGridCorrection(timelineId, {
            bpm: syncedBpm,
            gridOffsetSec: syncedOffset,
          });
        }
      }
      return result;
    } catch (err) {
      set({ autoTimelineBusy: false });
      reportError("analyzeTrackEnergy", err);
      throw err;
    }
  },


  detectAutoZones: async (timelineId) => {
    const state = get();
    const tl = state.showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return [];
    const analysis = state.trackEnergyByTimeline[timelineId];
    if (!analysis) {
      throw new Error("Analyze the track first");
    }

    let audioClipStartSec = 0;
    if (state.selectedTimelineClip) {
      const selTrk = tl.tracks.find((t) => t.id === state.selectedTimelineClip?.trackId);
      const selClip = selTrk?.clips[state.selectedTimelineClip.clipIndex];
      if (selClip?.audio_file) audioClipStartSec = selClip.start_sec;
    }
    if (audioClipStartSec === 0) {
      for (const tr of tl.tracks) {
        if ((tr.track_type ?? "untyped") === "music") {
          const c = tr.clips.find((cl) => Boolean(cl.audio_file));
          if (c) {
            audioClipStartSec = c.start_sec;
            break;
          }
        }
      }
    }

    const settings: AutoTimelineSettingsDef = {
      ...DEFAULT_AUTO_TIMELINE_SETTINGS,
      ...(tl.auto_settings ?? {}),
    };

    const vocabulary: SectionVocabulary = settings.vocabulary ?? "electronic";
    let zones: AutoZoneDef[];
    if (isTauriEnvironment()) {
      zones = await invoke<AutoZoneDef[]>("detect_auto_zones_command", {
        timelineId,
        cacheKey: analysis.cache_key,
        audioClipStartSec,
        profileId: settings.profile_id ?? null,
        beatsPerBar: settings.beats_per_bar,
        phraseBars: settings.phrase_bars,
        vocabulary,
      });
    } else {
      const profiles = state.showState.energy_profiles ?? [];
      const activeProf =
        profiles.find((p) => p.id === settings.profile_id) ??
        profiles[0] ??
        createDefaultEnergyProfile("ep_default", "Default");
      zones = detectAutoZonesFallback(
        analysis,
        tl,
        state.showState.bpm || 120,
        audioClipStartSec,
        activeProf,
        settings.beats_per_bar,
        settings.phrase_bars,
        vocabulary,
      );
    }

    await get().upsertTimeline({
      ...tl,
      auto_zones: zones,
      markers: syncAutoMarkersWithZones(tl.markers, zones, tl.auto_settings),
    });
    return zones;
  },


  updateAutoZones: async (timelineId, zones, coalesceKey) => {
    const tl = get().showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return;
    await get().upsertTimeline(
      {
        ...tl,
        auto_zones: zones,
        markers: syncAutoMarkersWithZones(tl.markers, zones, tl.auto_settings),
      },
      coalesceKey,
    );
  },


  updateAutoTimelineSettings: async (timelineId, patch, coalesceKey) => {
    const tl = get().showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return;
    const merged: AutoTimelineSettingsDef = {
      ...DEFAULT_AUTO_TIMELINE_SETTINGS,
      ...(tl.auto_settings ?? {}),
      ...patch,
    };
    await get().upsertTimeline({ ...tl, auto_settings: merged }, coalesceKey);
  },


  applyBeatGridCorrection: async (timelineId, { bpm, gridOffsetSec }) => {
    const tl = get().showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return;
    const clampedBpm = Math.max(20, Math.min(300, bpm));
    const clampedOffset = Math.max(0, gridOffsetSec);
    let nextTempoMap: TempoPointDef[];
    if (tl.tempo_map.length <= 1) {
      nextTempoMap = [{ at_sec: 0, bpm: clampedBpm }];
    } else {
      const baseBpm = Math.max(20, tl.tempo_map[0].bpm);
      const scale = clampedBpm / baseBpm;
      nextTempoMap = tl.tempo_map.map((pt) => ({
        ...pt,
        bpm: Math.max(20, Math.min(300, Number((pt.bpm * scale).toFixed(3)))),
      }));
    }
    await get().upsertTimeline({
      ...tl,
      grid_offset_sec: clampedOffset,
      tempo_map: nextTempoMap,
    });
  },


  generateAutoTimeline: async (timelineId) => {
    const state = get();
    const tl = state.showState.timelines.find((t) => t.id === timelineId);
    if (!tl) return null;
    const analysis = state.trackEnergyByTimeline[timelineId];

    let audioClipStartSec = 0;
    for (const tr of tl.tracks) {
      if ((tr.track_type ?? "untyped") === "music") {
        const c = tr.clips.find((cl) => Boolean(cl.audio_file));
        if (c) {
          audioClipStartSec = c.start_sec;
          break;
        }
      }
    }

    set({ autoTimelineBusy: true });
    try {
      if (isTauriEnvironment()) {
        if (!analysis) {
          throw new Error("Analyze the track first");
        }
        const dto = await invoke<{
          snapshot: ShowSnapshotDto;
          report: AutoTimelineReport;
        }>("generate_auto_timeline_command", {
          timelineId,
          cacheKey: analysis.cache_key,
          audioClipStartSec,
        });
        get().applyShowSnapshot(dto.snapshot);
        set({ autoTimelineReport: dto.report, autoTimelineBusy: false });
        return dto.report;
      }

      const profiles = state.showState.energy_profiles ?? [];
      const settings = tl.auto_settings ?? DEFAULT_AUTO_TIMELINE_SETTINGS;
      const activeProf =
        profiles.find((p) => p.id === settings.profile_id) ??
        profiles[0] ??
        createDefaultEnergyProfile("ep_default", "Default");
      const { timeline: nextTl, report } = generateAutoTimelineFallback(
        state.showState,
        tl,
        activeProf,
      );
      await get().upsertTimeline(nextTl);
      set({ autoTimelineReport: report, autoTimelineBusy: false });
      return report;
    } catch (err) {
      set({ autoTimelineBusy: false });
      reportError("generateAutoTimeline", err);
      throw err;
    }
  },

  };
}
