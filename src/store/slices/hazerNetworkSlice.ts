import { Channel,invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
timelineAudioPlayer
} from "../../lib/audioEngine";
import { reportError } from "../../lib/errorReporting";
import {
decodeBinaryFrame,
DMX_UNIVERSE_CHANNELS,
normalizeFramePayload
} from "../../lib/frameDecoder";
import {
type HazerLaneDef,
type HazerLaneRuntimeDto
} from "../../lib/liveControlLogic";
import {
computeSceneAlphaAt
} from "../../lib/mixerLogic";
import {
resolveUniverseDisplayConfig
} from "../../lib/patchLogic";
import {
computeTimelineContentDurationSec
} from "../../lib/timelineLogic";
import {
computeSimUsbDmxBindings,
synthesizeSimulationBuffer
} from "../simRuntime";
import {
invokeSafe,
isTauriEnvironment,
parkKey,
storeRuntimeRefs
} from "../storage";
import type {
EngineSnapshotDto,
ShowSnapshotDto,
StoreGet,
StoreSet,
TaktStoreState,
UsbDmxDeviceInfo
} from "../types";

export function createHazerNetworkSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<TaktStoreState, "applyBinaryFrame" | "applyEngineSnapshot" | "refreshSnapshot" | "initEngineConnection" | "setChannelPark" | "clearAllParked" | "setBlackout" | "setGrandMaster" | "setNetworkAdapter" | "setOutputEnabled" | "refreshUsbDmxDevices" | "setPreferredUsbDmxDevice" | "upsertHazerLane" | "deleteHazerLane" | "setHazerArmed" | "setHazerLevels" | "triggerHazerBurst" | "stopHazerBurst" | "disarmAllHazers"> {
  return {
  applyBinaryFrame: (buffer) => {
    const decoded = decodeBinaryFrame(buffer);
    set((state) => {
      const nextDmx: Record<number, Uint8Array> = { ...state.dmxByUniverse };
      decoded.universes.forEach((uData, idx) => {
        const uniId = state.universes[idx]?.id ?? idx + 1;
        nextDmx[uniId] = uData;
      });
      let activeScenesChanged = false;
      for (let i = 0; i < state.activeScenes.length; i++) {
        const inst = state.activeScenes[i];
        if (
          inst.release_t_sec !== null &&
          decoded.tSec >= inst.release_t_sec &&
          computeSceneAlphaAt(inst, decoded.tSec) <= 1e-6
        ) {
          activeScenesChanged = true;
          break;
        }
      }
      const nextActiveScenes = activeScenesChanged
        ? state.activeScenes.filter(
            (inst) =>
              !(
                inst.release_t_sec !== null &&
                decoded.tSec >= inst.release_t_sec &&
                computeSceneAlphaAt(inst, decoded.tSec) <= 1e-6
              ),
          )
        : state.activeScenes;
      return {
        dmxByUniverse: nextDmx,
        cellPreviewRgbd: decoded.cellPreviewRgbd,
        activeScenes: nextActiveScenes,
        telemetry: {
          revision: decoded.revision,
          tSec: decoded.tSec,
          meanUs: decoded.meanUs,
          maxJitterUs: decoded.maxJitterUs,
          p99JitterUs: decoded.p99JitterUs,
          droppedFrames: decoded.droppedFrames,
        },
      };
    });
  },


  applyEngineSnapshot: (snapshot) => {
    const parked: Record<string, number> = {};
    for (const p of snapshot.parked_channels) {
      parked[parkKey(p.universe, p.channel)] = p.value;
    }

    const learnedCompleted =
      get().midiLearnTarget !== null && snapshot.midi_status?.learn_active === false;
    const prevShowRevision = get().showRevision;
    const prevFixtureLibRev = get().fixtureLibraryRevision;
    const externalShowChanged =
      isTauriEnvironment() &&
      snapshot.show_revision !== undefined &&
      prevShowRevision > 0 &&
      snapshot.show_revision !== prevShowRevision;
    const externalFixturesChanged =
      isTauriEnvironment() &&
      snapshot.fixture_library_revision !== undefined &&
      snapshot.fixture_library_revision > prevFixtureLibRev;

    set((state) => {
      const nextDmx: Record<number, Uint8Array> = {};
      for (const u of snapshot.universes) {
        nextDmx[u.id] =
          state.dmxByUniverse[u.id] ?? new Uint8Array(DMX_UNIVERSE_CHANNELS);
      }

      return {
        grandMaster: snapshot.grand_master,
        blackout: snapshot.blackout,
        parkedChannels: parked,
        liveLayers: snapshot.live_layers ?? state.liveLayers,
        activeScenes: snapshot.active_scenes ?? state.activeScenes,
        liveBpm: snapshot.live_bpm ?? state.liveBpm,
        tapSyncMode: snapshot.tap_sync_mode ?? state.tapSyncMode,
        beatPhase: snapshot.beat_phase ?? state.beatPhase,
        beatIndex: snapshot.beat_index ?? state.beatIndex,
        ...(snapshot.beat_index !== undefined && snapshot.beat_phase !== undefined
          ? {
              beatAnchorValue: snapshot.beat_index + snapshot.beat_phase,
              beatAnchorPerfMs:
                typeof performance !== "undefined"
                  ? performance.now()
                  : Date.now(),
            }
          : {}),
        speedMultiplier: snapshot.speed_multiplier ?? state.speedMultiplier,
        speedFrozen: snapshot.speed_frozen ?? state.speedFrozen,
        flashStrobeActive:
          snapshot.flash_strobe_active ?? state.flashStrobeActive,
        liveFadeOverrideSec:
          snapshot.live_fade_override_sec !== undefined
            ? snapshot.live_fade_override_sec
            : state.liveFadeOverrideSec,
        quickColorOverrideHex:
          snapshot.quick_color_override_hex !== undefined
            ? snapshot.quick_color_override_hex
            : state.quickColorOverrideHex,
        groupDimmerOverrides:
          snapshot.group_dimmer_overrides ?? state.groupDimmerOverrides,
        liveFaderValues:
          snapshot.live_fader_values ?? state.liveFaderValues,
        liveMainColor: snapshot.live_main_color ?? state.liveMainColor,
        liveAccentColor: snapshot.live_accent_color ?? state.liveAccentColor,
        colorMixOverrides:
          snapshot.color_mix_overrides ?? state.colorMixOverrides,
        cueList: snapshot.cue_list ?? state.cueList,
        ...(learnedCompleted ? { midiLearnTarget: null } : {}),
        midiStatus: snapshot.midi_status
          ? {
              ...state.midiStatus,
              ...snapshot.midi_status,
              input_ports:
                snapshot.midi_status.input_ports.length > 0
                  ? snapshot.midi_status.input_ports
                  : state.midiStatus.input_ports,
              output_ports:
                snapshot.midi_status.output_ports.length > 0
                  ? snapshot.midi_status.output_ports
                  : state.midiStatus.output_ports,
            }
          : state.midiStatus,
        liveAudioConfig: snapshot.live_audio_config ?? state.liveAudioConfig,
        liveAudioMetrics: snapshot.live_audio_metrics ?? state.liveAudioMetrics,
        liveAudioLastError:
          snapshot.live_audio_last_error !== undefined
            ? snapshot.live_audio_last_error
            : state.liveAudioLastError,
        externalSync: snapshot.external_sync ?? state.externalSync,
        autopilotStatus: snapshot.autopilot_status ?? state.autopilotStatus,
        localApiStatus: snapshot.local_api ?? state.localApiStatus,
        externalControlStatus:
          snapshot.external_control ?? state.externalControlStatus,
        hazerRuntime: snapshot.hazer_runtime ?? state.hazerRuntime,
        discoveredRdmDevices:
          snapshot.discovered_rdm_devices ?? state.discoveredRdmDevices,
        livePositionOverrides:
          snapshot.live_position_overrides ?? state.livePositionOverrides,
        liveBeamOverrides:
          snapshot.live_beam_overrides ?? state.liveBeamOverrides,
        calibrationPreview:
          snapshot.calibration_preview !== undefined
            ? snapshot.calibration_preview
            : null,
        aimHighlight:
          snapshot.aim_highlight !== undefined
            ? snapshot.aim_highlight
            : null,
        fixtureLibraryRevision:
          snapshot.fixture_library_revision ?? state.fixtureLibraryRevision,
        activeTimelineId:
          snapshot.active_timeline_id !== undefined
            ? snapshot.active_timeline_id
            : state.activeTimelineId,
        timelinePlaying:
          snapshot.timeline_playing !== undefined
            ? snapshot.timeline_playing
            : state.timelinePlaying,
        ...(() => {
          const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
          const nextPlaying =
            snapshot.timeline_playing !== undefined
              ? snapshot.timeline_playing
              : state.timelinePlaying;
          const snapHead = snapshot.timeline_playhead_sec;
          if (snapHead === undefined) {
            return {
              timelinePlayheadSec: state.timelinePlayheadSec,
              timelinePlayheadAnchorMs: state.timelinePlayheadAnchorMs,
            };
          }
          if (nextPlaying && state.timelinePlaying) {
            const predicted =
              state.timelinePlayheadSec +
              Math.max(0, (nowMs - state.timelinePlayheadAnchorMs) / 1000);
            if (Math.abs(predicted - snapHead) < 0.12) {
              return {
                timelinePlayheadSec: state.timelinePlayheadSec,
                timelinePlayheadAnchorMs: state.timelinePlayheadAnchorMs,
              };
            }
          }
          return {
            timelinePlayheadSec: snapHead,
            timelinePlayheadAnchorMs: nowMs,
          };
        })(),
        latencyOffsetMs:
          snapshot.latency_offset_ms !== undefined
            ? snapshot.latency_offset_ms
            : state.latencyOffsetMs,
        universes: snapshot.universes,
        dmxByUniverse: nextDmx,
        interfaces: snapshot.interfaces,
        adapterSelection: snapshot.adapter_selection,
        isOffline: snapshot.is_offline,
        lastNetworkError:
          snapshot.last_network_error !== undefined
            ? snapshot.last_network_error
            : state.lastNetworkError,
        usbDmxDevices:
          snapshot.usb_dmx_devices !== undefined
            ? snapshot.usb_dmx_devices
            : state.usbDmxDevices,
        usbDmxBindings:
          snapshot.usb_dmx_bindings !== undefined
            ? snapshot.usb_dmx_bindings
            : state.usbDmxBindings,
        lastUsbDmxError:
          snapshot.last_usb_dmx_error !== undefined
            ? snapshot.last_usb_dmx_error
            : state.lastUsbDmxError,
        preferredUsbDmxSerial:
          snapshot.preferred_usb_dmx_serial !== undefined
            ? snapshot.preferred_usb_dmx_serial
            : state.preferredUsbDmxSerial,
        preferredUsbDmxPort:
          snapshot.preferred_usb_dmx_port !== undefined
            ? snapshot.preferred_usb_dmx_port
            : state.preferredUsbDmxPort,
        outputEnabled: snapshot.output_enabled ?? state.outputEnabled,
        discoveryAvailable: snapshot.discovery_available,
        activeInterface: snapshot.active_interface,
        discoveredNodes: snapshot.discovered_nodes,
        jitterSamplesUs: snapshot.jitter_samples_us,
        identifiedFixtureId:
          snapshot.identified_fixture_id !== undefined
            ? snapshot.identified_fixture_id
            : state.identifiedFixtureId,
        telemetry: {
          ...state.telemetry,
          meanUs: snapshot.jitter_stats.mean_us,
          maxJitterUs: snapshot.jitter_stats.max_jitter_us,
          p99JitterUs: snapshot.jitter_stats.p99_jitter_us,
          droppedFrames: snapshot.jitter_stats.dropped_frames,
        },
      };
    });

    if (learnedCompleted || externalShowChanged) {
      void get().loadShowSnapshot();
    }
    if (externalFixturesChanged) {
      void get().loadFixtures();
    }
  },


  refreshSnapshot: async () => {
    if (!isTauriEnvironment()) return;
    try {
      const snapshot = await invoke<EngineSnapshotDto>("get_engine_snapshot");
      storeRuntimeRefs.lastSnapshotPollFailed = false;
      get().applyEngineSnapshot(snapshot);
    } catch (err) {
      if (!storeRuntimeRefs.lastSnapshotPollFailed) {
        storeRuntimeRefs.lastSnapshotPollFailed = true;
        reportError("Engine status refresh failed", err, { level: "warn" });
      }
    }
  },


  initEngineConnection: () => {
    if (isTauriEnvironment()) {
      let active = true;
      let rafId: number | null = null;
      let ackScheduled = false;

      const scheduleAck = () => {
        if (ackScheduled || !active) return;
        ackScheduled = true;
        const ackCb = () => {
          ackScheduled = false;
          if (active) {
            void invoke("ack_frame").catch(() => undefined);
          }
        };
        if (typeof requestAnimationFrame === "function") {
          rafId = requestAnimationFrame(ackCb);
        } else {
          setTimeout(ackCb, 0);
        }
      };

      const channel = new Channel<ArrayBuffer | Uint8Array | number[]>();
      channel.onmessage = (payload) => {
        if (!active) return;
        try {
          const buf = normalizeFramePayload(payload);
          get().applyBinaryFrame(buf);
        } finally {
          scheduleAck();
        }
      };

      void get().refreshSnapshot();
      void get().loadFixtures();
      void get().loadShowSnapshot({ markClean: true, replaceBanks: true });
      void get().loadRecentProjects();
      let startupReleaseTimer: ReturnType<typeof setTimeout> | null = null;
      if (get().autoCheckReleasesOnStartup && !import.meta.env.VITEST) {
        startupReleaseTimer = setTimeout(() => {
          if (active) {
            void get().checkForNewRelease({ silent: true });
          }
        }, 2500);
      }
      void invoke<boolean>("set_autosave_enabled_command", {
        enabled: get().autosaveEnabled,
      })
        .catch(() => undefined)
        .finally(() => {
          void get().checkAutosaveRecovery();
        });
      void invoke("subscribe_frames", { channel }).catch((err) => {
        reportError("DMX frame stream subscription failed", err, {
          notify: (msg) => set({ patchToast: msg }),
        });
      });

      timelineAudioPlayer.setClockPublisher((payload) => {
        if (!active) return;
        void invoke("publish_audio_clock_snapshot_command", {
          samplesPlayed: payload.samplesPlayed,
          sampleRate: payload.sampleRate,
          bufferDurationMs: payload.bufferDurationMs,
          isPlaying: payload.isPlaying,
        }).catch(() => undefined);
      });

      const pollTimer = setInterval(() => {
        if (active) {
          void get().refreshSnapshot();
        }
      }, 1000);

      let unlistenApiEvent: (() => void) | null = null;
      let runtimeSyncTimer: ReturnType<typeof setTimeout> | null = null;
      void Promise.resolve()
        .then(() =>
          listen<{ event?: string }>("taktlight:api-event", (ev) => {
            if (!active) return;
            const kind = ev.payload?.event;
            if (kind === "show_updated") {
              void get().loadShowSnapshot();
              void get().refreshSnapshot();
            } else if (kind === "fixtures_updated") {
              void get().loadFixtures();
            } else if (runtimeSyncTimer === null) {
              runtimeSyncTimer = setTimeout(() => {
                runtimeSyncTimer = null;
                if (active) void get().refreshSnapshot();
              }, 30);
            }
          }),
        )
        .then((fn) => {
          if (!active) fn();
          else unlistenApiEvent = fn;
        })
        .catch(() => undefined);

      return () => {
        active = false;
        if (startupReleaseTimer !== null) {
          clearTimeout(startupReleaseTimer);
        }
        if (runtimeSyncTimer !== null) {
          clearTimeout(runtimeSyncTimer);
        }
        unlistenApiEvent?.();
        timelineAudioPlayer.setClockPublisher(null);
        clearInterval(pollTimer);
        if (rafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
        }
      };
    }

    let tick = 0;
    const simTimer = setInterval(() => {
      const state = get();
      const pseudoJitter =
        Math.sin(tick * 1.7) * 14.0 + Math.cos(tick * 0.9) * 6.0;
      const sample = 22727.0 + pseudoJitter;
      const nextSamples =
        state.jitterSamplesUs.length >= 256
          ? [...state.jitterSamplesUs.slice(1), sample]
          : [...state.jitterSamplesUs, sample];

      if (state.timelinePlaying && state.activeTimelineId) {
        const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
        const tl = state.showState.timelines.find((t) => t.id === state.activeTimelineId);
        const contentDur = tl ? computeTimelineContentDurationSec(tl.tracks) : 0;
        const elapsed = Math.max(0, (nowMs - state.timelinePlayheadAnchorMs) / 1000);
        const rawHead = state.timelinePlayheadSec + elapsed;
        const hasLoopRegion =
          Boolean(tl?.loop_region_enabled) &&
          tl?.loop_in_sec != null &&
          tl?.loop_out_sec != null &&
          tl.loop_out_sec > tl.loop_in_sec + 0.05;
        if (hasLoopRegion && rawHead >= tl!.loop_out_sec!) {
          const loopIn = tl!.loop_in_sec!;
          const loopLen = tl!.loop_out_sec! - loopIn;
          const wrapped = loopIn + ((rawHead - loopIn) % loopLen);
          set({
            jitterSamplesUs: nextSamples,
            timelinePlayheadSec: wrapped,
            timelinePlayheadAnchorMs: nowMs,
            _simTimelineAnchorTSec: state.telemetry.tSec,
          });
        } else if (contentDur > 0 && rawHead >= contentDur) {
          if (tl?.loop_timeline) {
            const wrapped = rawHead % contentDur;
            set({
              jitterSamplesUs: nextSamples,
              timelinePlayheadSec: wrapped,
              timelinePlayheadAnchorMs: nowMs,
              _simTimelineAnchorTSec: state.telemetry.tSec,
            });
          } else {
            const ownerScene = state.showState.scenes.find(
              (s) => s.timeline_ref === state.activeTimelineId,
            );
            set({
              jitterSamplesUs: nextSamples,
              timelinePlaying: false,
              timelinePlayheadSec: contentDur,
              timelinePlayheadAnchorMs: nowMs,
              activeScenes: ownerScene
                ? state.activeScenes.filter((a) => a.scene_id !== ownerScene.id)
                : state.activeScenes,
            });
          }
        } else {
          set({ jitterSamplesUs: nextSamples });
        }
      } else {
        set({ jitterSamplesUs: nextSamples });
      }

      get().applyBinaryFrame(
        synthesizeSimulationBuffer({
          ...get(),
          jitterSamplesUs: nextSamples,
        }),
      );
      tick += 1;
    }, 23);

    return () => {
      clearInterval(simTimer);
    };
  },


  setChannelPark: async (universe, channel, value) => {
    if (channel < 1 || channel > 512) return;
    const clamped =
      value === null ? null : Math.max(0, Math.min(255, Math.round(value)));

    if (clamped !== null) {
      const existingUnis = get().universes;
      if (!existingUnis.some((u) => u.id === universe)) {
        const sorted = [...existingUnis].sort((a, b) => a.id - b.id);
        let curId = sorted[sorted.length - 1]?.id ?? 0;
        while (curId < universe) {
          const nextId = curId + 1;
          if (!get().universes.some((u) => u.id === nextId)) {
            const { config } = resolveUniverseDisplayConfig(get().universes, nextId);
            await get().configureUniverse({ ...config, id: nextId, review_output: false });
          }
          curId = nextId;
        }
      }
    }

    set((state) => {
      const nextParked = { ...state.parkedChannels };
      const key = parkKey(universe, channel);
      if (clamped === null) {
        delete nextParked[key];
      } else {
        nextParked[key] = clamped;
      }
      return { parkedChannels: nextParked };
    });

    if (isTauriEnvironment()) {
      await invokeSafe(
        "set_channel_park",
        { universe, channel, value: clamped },
        "Failed to park DMX channel",
        (msg) => set({ patchToast: msg }),
      );
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },


  clearAllParked: async (universe) => {
    set((state) => {
      if (universe === undefined) {
        return { parkedChannels: {} };
      }
      const nextParked: Record<string, number> = {};
      const prefix = `${universe}:`;
      for (const [k, v] of Object.entries(state.parkedChannels)) {
        if (!k.startsWith(prefix)) {
          nextParked[k] = v;
        }
      }
      return { parkedChannels: nextParked };
    });

    if (isTauriEnvironment()) {
      await invokeSafe(
        "clear_all_parked_channels",
        { universe: universe ?? null },
        "Failed to clear parked channels",
        (msg) => set({ patchToast: msg }),
      );
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },


  setBlackout: async (active) => {
    set({ blackout: active });
    if (isTauriEnvironment()) {
      await invokeSafe(
        "set_blackout",
        { active },
        "Failed to toggle blackout",
        (msg) => set({ patchToast: msg }),
      );
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },


  setGrandMaster: async (value) => {
    const clamped = Number.isNaN(value) ? 1.0 : Math.max(0, Math.min(1, value));
    set({ grandMaster: clamped });
    if (isTauriEnvironment()) {
      await invokeSafe(
        "set_grand_master",
        { value: clamped },
        "Failed to set grand master",
        (msg) => set({ patchToast: msg }),
      );
    } else {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },


  setNetworkAdapter: async (selection) => {
    set({
      adapterSelection: selection,
      isOffline: selection.mode === "offline",
      ...(selection.mode === "offline" ? { lastNetworkError: null } : {}),
    });
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<EngineSnapshotDto>(
        "set_network_adapter",
        { selection },
        "Failed to switch network adapter",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) {
        get().applyEngineSnapshot(snapshot);
      }
    }
  },


  setOutputEnabled: async (enabled) => {
    set((state) => ({
      outputEnabled: enabled,
      usbDmxBindings: isTauriEnvironment()
        ? state.usbDmxBindings
        : state.usbDmxBindings.map((b) =>
            b.resolved_port
              ? { ...b, state: enabled ? "connected" : "paused" }
              : b,
          ),
    }));
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<EngineSnapshotDto>(
        "set_output_enabled_command",
        { enabled },
        "Failed to toggle network output",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) {
        get().applyEngineSnapshot(snapshot);
      }
    }
  },


  refreshUsbDmxDevices: async () => {
    if (isTauriEnvironment()) {
      const devices = await invokeSafe<UsbDmxDeviceInfo[]>(
        "list_usb_dmx_devices",
        undefined,
        "Failed to scan USB-DMX devices",
        (msg) => set({ patchToast: msg }),
      );
      if (devices) {
        set({ usbDmxDevices: devices });
        await get().refreshSnapshot();
        return devices;
      }
      return get().usbDmxDevices;
    }
    const state = get();
    return state.usbDmxDevices;
  },


  setPreferredUsbDmxDevice: async (serial, port) => {
    const cleanedSerial = serial?.trim() || null;
    const cleanedPort = port?.trim() || null;
    if (isTauriEnvironment()) {
      const snapshot = await invokeSafe<EngineSnapshotDto>(
        "set_preferred_usb_dmx_device",
        { serial: cleanedSerial, port: cleanedPort },
        "Failed to set preferred USB-DMX device",
        (msg) => set({ patchToast: msg }),
      );
      if (snapshot) {
        get().applyEngineSnapshot(snapshot);
      }
      return;
    }
    set((state) => ({
      preferredUsbDmxSerial: cleanedSerial,
      preferredUsbDmxPort: cleanedPort,
      usbDmxBindings: computeSimUsbDmxBindings(
        state.universes,
        state.usbDmxDevices,
        cleanedSerial,
        cleanedPort,
        state.outputEnabled,
      ),
    }));
  },


  upsertHazerLane: async (lane) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "upsert_hazer_lane_command",
        { lane },
        "Failed to save hazer safety lane",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => {
      const existing = state.showState.hazer_lanes ?? [];
      const cleaned: HazerLaneDef = {
        ...lane,
        id: lane.id.trim() || `hz_${existing.length + 1}`,
        name: lane.name.trim() || "Stage Hazer",
        universe: Math.max(1, Math.round(lane.universe)),
        output_channel: Math.max(1, Math.min(512, Math.round(lane.output_channel))),
        fan_channel:
          lane.fan_channel != null
            ? Math.max(1, Math.min(512, Math.round(lane.fan_channel)))
            : null,
        max_output_dmx: Math.max(1, Math.min(255, Math.round(lane.max_output_dmx ?? 255))),
        max_burst_sec: Math.max(1, Math.min(60, lane.max_burst_sec ?? 10)),
        cooldown_sec: Math.max(0, Math.min(120, lane.cooldown_sec ?? 0)),
      };
      const next = existing.some((h) => h.id === cleaned.id)
        ? existing.map((h) => (h.id === cleaned.id ? cleaned : h))
        : [...existing, cleaned];
      return {
        showState: { ...state.showState, hazer_lanes: next },
        isDirty: true,
      };
    });
  },


  deleteHazerLane: async (laneId) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "delete_hazer_lane_command",
        { laneId },
        "Failed to delete hazer safety lane",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => {
      const nextRuntime = { ...state.hazerRuntime };
      delete nextRuntime[laneId];
      return {
        showState: {
          ...state.showState,
          hazer_lanes: (state.showState.hazer_lanes ?? []).filter(
            (h) => h.id !== laneId,
          ),
        },
        hazerRuntime: nextRuntime,
        isDirty: true,
      };
    });
  },


  setHazerArmed: async (laneId, armed) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_hazer_armed_command",
        { laneId, armed },
        "Failed to arm/disarm hazer lane",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => {
      const prev: HazerLaneRuntimeDto = state.hazerRuntime[laneId] ?? {
        armed: false,
        output_level: 0,
        fan_level: 0.5,
        burst_active: false,
        burst_remaining_sec: 0,
        burst_duration_sec: 5,
        burst_level: 1,
      };
      return {
        hazerRuntime: {
          ...state.hazerRuntime,
          [laneId]: {
            ...prev,
            armed,
            output_level: armed ? prev.output_level : 0,
            burst_active: armed ? prev.burst_active : false,
            burst_remaining_sec: armed ? prev.burst_remaining_sec : 0,
          },
        },
      };
    });
  },


  setHazerLevels: async (laneId, outputLevel = null, fanLevel = null) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_hazer_levels_command",
        { laneId, outputLevel, fanLevel },
        "Failed to update hazer levels",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => {
      const prev: HazerLaneRuntimeDto = state.hazerRuntime[laneId] ?? {
        armed: false,
        output_level: 0,
        fan_level: 0.5,
        burst_active: false,
        burst_remaining_sec: 0,
        burst_duration_sec: 5,
        burst_level: 1,
      };
      return {
        hazerRuntime: {
          ...state.hazerRuntime,
          [laneId]: {
            ...prev,
            output_level:
              outputLevel !== null
                ? Math.max(0, Math.min(1, outputLevel))
                : prev.output_level,
            fan_level:
              fanLevel !== null
                ? Math.max(0, Math.min(1, fanLevel))
                : prev.fan_level,
          },
        },
      };
    });
  },


  triggerHazerBurst: async (laneId, durationSec, level = 1) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "trigger_hazer_burst_command",
        { laneId, durationSec: durationSec ?? null, level },
        "Failed to trigger hazer burst",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const lane = (state.showState.hazer_lanes ?? []).find((h) => h.id === laneId);
    const prev = state.hazerRuntime[laneId];
    if (!lane || !prev?.armed) {
      set({ patchToast: `Hazer lane '${laneId}' must be armed before bursting` });
      return;
    }
    const dur = Math.max(
      0.5,
      Math.min(lane.max_burst_sec, durationSec ?? Math.min(lane.max_burst_sec, 5)),
    );
    set((s) => ({
      hazerRuntime: {
        ...s.hazerRuntime,
        [laneId]: {
          ...prev,
          burst_active: true,
          burst_duration_sec: dur,
          burst_remaining_sec: dur,
          burst_level: Math.max(0, Math.min(1, level)),
        },
      },
    }));
  },


  stopHazerBurst: async (laneId) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "stop_hazer_burst_command",
        { laneId },
        "Failed to stop hazer burst",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => {
      const prev = state.hazerRuntime[laneId];
      if (!prev) return {};
      return {
        hazerRuntime: {
          ...state.hazerRuntime,
          [laneId]: {
            ...prev,
            burst_active: false,
            burst_remaining_sec: 0,
          },
        },
      };
    });
  },


  disarmAllHazers: async () => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "disarm_all_hazers_command",
        undefined,
        "Failed to disarm hazer lanes",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => {
      const next: Record<string, HazerLaneRuntimeDto> = {};
      for (const [id, rt] of Object.entries(state.hazerRuntime)) {
        next[id] = {
          ...rt,
          armed: false,
          output_level: 0,
          burst_active: false,
          burst_remaining_sec: 0,
        };
      }
      return { hazerRuntime: next };
    });
  },

  };
}
