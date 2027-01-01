import {
type AudioInputDeviceInfo,
buildMidiControllerPreset,
createDefaultEnergyProfile,
type EnergyAutoPilotConfig,
type EnergyTier,
type LiveAudioConfig,
MAX_MIDI_BANKS,
type MidiBindingDef,
type MidiDeviceStatus,
resolveColorSceneIds,
resolveTierSceneIds
} from "../../lib/liveControlLogic";
import {
invokeSafe,
isTauriEnvironment,
storeRuntimeRefs
} from "../storage";
import type {
EngineSnapshotDto,
ShowSnapshotDto,
StoreGet,
StoreSet,
TaktStoreState
} from "../types";

export function createAudioMidiSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<TaktStoreState, "refreshMidiPorts" | "connectMidiInput" | "connectMidiOutput" | "setMidiLearnTarget" | "upsertMidiBinding" | "deleteMidiBinding" | "simulateMidiEvent" | "refreshAudioInputDevices" | "configureLiveAudio" | "upsertEnergyProfile" | "deleteEnergyProfile" | "configureEnergyAutoPilot" | "triggerAutoPilotNext" | "promoteAutoPilotScene" | "setExternalSyncSource" | "setLiveIoSubTab" | "applyMidiPreset" | "setMidiBank" | "setMidiSoftTakeover"> {
  return {
  refreshMidiPorts: async () => {
    if (isTauriEnvironment()) {
      const status = await invokeSafe<MidiDeviceStatus>(
        "list_midi_ports_command",
        undefined,
        "Failed to list MIDI ports",
        (msg) => set({ patchToast: msg }),
      );
      if (status) set({ midiStatus: status });
      return;
    }
    set((state) => ({
      midiStatus: {
        ...state.midiStatus,
        input_ports:
          state.midiStatus.input_ports.length > 0
            ? state.midiStatus.input_ports
            : [{ index: 0, name: "Virtual MIDI Controller (Sim)" }],
        output_ports:
          state.midiStatus.output_ports.length > 0
            ? state.midiStatus.output_ports
            : [{ index: 0, name: "Virtual MIDI Feedback (Sim)" }],
      },
    }));
  },


  connectMidiInput: async (portName) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "connect_midi_input_command",
        { portName },
        "Failed to connect MIDI input",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => ({
      midiStatus: { ...state.midiStatus, connected_input: portName },
    }));
  },


  connectMidiOutput: async (portName) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "connect_midi_output_command",
        { portName },
        "Failed to connect MIDI output",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => ({
      midiStatus: { ...state.midiStatus, connected_output: portName },
    }));
  },


  setMidiLearnTarget: async (target) => {
    set((state) => ({
      midiLearnTarget: target,
      midiStatus: {
        ...state.midiStatus,
        learn_active: target !== null,
        learn_target: target ? target.type : null,
      },
    }));
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_midi_learn_target_command",
        { target },
        "Failed to toggle MIDI learn",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
    }
  },


  upsertMidiBinding: async (binding) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "upsert_midi_binding_command",
        { binding },
        "Failed to save MIDI binding",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => {
      const existing = state.showState.midi_mappings ?? [];
      const next = existing.some((b) => b.id === binding.id)
        ? existing.map((b) => (b.id === binding.id ? binding : b))
        : [...existing, binding];
      return {
        showState: { ...state.showState, midi_mappings: next },
        isDirty: true,
      };
    });
  },


  deleteMidiBinding: async (bindingId) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "delete_midi_binding_command",
        { bindingId },
        "Failed to delete MIDI binding",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => ({
      showState: {
        ...state.showState,
        midi_mappings: (state.showState.midi_mappings ?? []).filter(
          (b) => b.id !== bindingId,
        ),
      },
      isDirty: true,
    }));
  },


  simulateMidiEvent: async (event, tSec) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "simulate_midi_event_command",
        { event, tSec: tSec ?? null },
        "Failed to process MIDI event",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const state = get();
    const learnTarget = state.midiLearnTarget;
    if (
      learnTarget &&
      (event.kind === "note_on" || event.kind === "control_change")
    ) {
      const kind = event.kind === "control_change" ? "control_change" : "note";
      const number =
        event.kind === "control_change" ? event.controller : event.note;
      const binding: MidiBindingDef = {
        id: `midi_${event.channel}_${kind}_${number}`,
        channel: event.channel,
        kind,
        number,
        target: learnTarget,
        feedback_enabled: true,
        feedback_on_value: 127,
        feedback_off_value: 0,
      };
      await get().upsertMidiBinding(binding);
      await get().setMidiLearnTarget(null);
      set((s) => ({
        midiStatus: {
          ...s.midiStatus,
          last_message: `Ch${event.channel + 1} ${kind === "control_change" ? "CC" : "Note"} ${number}`,
        },
      }));
      return;
    }
    // Dispatch simulated MIDI bindings in browser mode
    const bindings = state.showState.midi_mappings ?? [];
    for (const b of bindings) {
      if (event.kind === "note_on" && b.kind === "note" && b.number === event.note) {
        if (b.channel !== 255 && b.channel !== event.channel) continue;
        if (b.target.type === "blackout") await get().setBlackout(!get().blackout);
        else if (b.target.type === "tap_tempo") await get().tapTempo(tSec);
        else if (b.target.type === "flash_strobe") await get().setFlashStrobe(true);
        else if (b.target.type === "speed_freeze")
          await get().setSpeedFrozen(!get().speedFrozen, tSec);
        else if (b.target.type === "speed_multiplier")
          await get().setSpeedMultiplier(b.target.multiplier, tSec);
        else if (b.target.type === "scene_trigger")
          await get().triggerScene(b.target.scene_id, tSec);
      } else if (event.kind === "note_off" && b.kind === "note" && b.number === event.note) {
        if (b.channel !== 255 && b.channel !== event.channel) continue;
        if (b.target.type === "flash_strobe") {
          await get().setFlashStrobe(false);
        } else if (b.target.type === "scene_trigger") {
          const targetSceneId = b.target.scene_id;
          const scene = state.showState.scenes.find((sc) => sc.id === targetSceneId);
          if (scene?.flash_mode) {
            await get().releaseScene(targetSceneId, tSec);
          }
        }
      } else if (
        event.kind === "control_change" &&
        b.kind === "control_change" &&
        b.number === event.controller
      ) {
        if (b.channel !== 255 && b.channel !== event.channel) continue;
        const norm = event.value / 127;
        if (b.target.type === "grand_master") await get().setGrandMaster(norm);
        else if (b.target.type === "group_dimmer")
          await get().setGroupDimmerOverride(b.target.group_id, norm);
      }
    }
  },


  refreshAudioInputDevices: async () => {
    if (isTauriEnvironment()) {
      const devices = await invokeSafe<AudioInputDeviceInfo[]>(
        "list_audio_input_devices_command",
        undefined,
        "Failed to list audio input devices",
        (msg) => set({ patchToast: msg }),
      );
      if (devices) set({ audioInputDevices: devices });
      return;
    }
    set({
      audioInputDevices: [
        { name: "Default Microphone (Sim)", is_loopback: false, is_default: true },
        { name: "System Audio [WASAPI Loopback] (Sim)", is_loopback: true, is_default: false },
      ],
    });
  },


  configureLiveAudio: async (partialConfig) => {
    const config: LiveAudioConfig = {
      ...get().liveAudioConfig,
      ...partialConfig,
    };
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "configure_live_audio_command",
        { config },
        "Failed to configure live audio",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set({ liveAudioConfig: config });
  },


  upsertEnergyProfile: async (profile) => {
    const seq = ++storeRuntimeRefs.energyProfileSaveSeq;
    // Optimistically update local store immediately so rapid sequential edits never overwrite each other
    set((state) => {
      const existing = state.showState.energy_profiles ?? [];
      const next = existing.some((p) => p.id === profile.id)
        ? existing.map((p) => (p.id === profile.id ? profile : p))
        : [...existing, profile];
      return {
        showState: { ...state.showState, energy_profiles: next },
        isDirty: true,
        patchToast: isTauriEnvironment()
          ? state.patchToast
          : `Saved Energy Profile '${profile.name}'`,
      };
    });
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "upsert_energy_profile_command",
        { profile },
        "Failed to save energy profile",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) {
        if (seq === storeRuntimeRefs.energyProfileSaveSeq) {
          get().applyShowSnapshot(snap);
        } else {
          // A newer optimistic profile edit happened while this IPC call was in flight;
          // apply revision/undo/plan metadata without overwriting the newer energy_profiles.
          const latestProfiles = get().showState.energy_profiles;
          get().applyShowSnapshot({
            ...snap,
            show: {
              ...snap.show,
              energy_profiles: latestProfiles,
            },
          });
        }
        if (get().autopilotStatus.enabled) {
          const engSnap = await invokeSafe<EngineSnapshotDto>(
            "get_engine_snapshot",
            undefined,
            "Failed to sync Auto-Pilot state",
          );
          if (engSnap) get().applyEngineSnapshot(engSnap);
        }
      }
      return;
    }
  },


  deleteEnergyProfile: async (profileId) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "delete_energy_profile_command",
        { profileId },
        "Failed to delete energy profile",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => ({
      showState: {
        ...state.showState,
        energy_profiles: (state.showState.energy_profiles ?? []).filter(
          (p) => p.id !== profileId,
        ),
      },
      isDirty: true,
      patchToast: "Deleted Energy Profile",
    }));
  },


  configureEnergyAutoPilot: async (partial) => {
    const prev = get().autopilotStatus;
    const profiles = get().showState.energy_profiles ?? [];
    const profileId =
      partial.profile_id !== undefined
        ? partial.profile_id
        : (prev.active_profile_id ?? profiles[0]?.id ?? null);
    const config: EnergyAutoPilotConfig = {
      enabled: partial.enabled ?? prev.enabled,
      profile_id: profileId,
      tier_locked: partial.tier_locked ?? prev.tier_locked,
      forced_tier:
        partial.forced_tier !== undefined
          ? partial.forced_tier
          : prev.forced_tier,
      resume_if_paused: partial.resume_if_paused ?? true,
    };
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "configure_energy_autopilot_command",
        { config, tSec: null },
        "Failed to configure Energy Auto-Pilot",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const activeProfile =
      profiles.find((p) => p.id === config.profile_id) ??
      profiles[0] ??
      createDefaultEnergyProfile("ep_default", "Auto-Pilot");
    const effectiveTier =
      config.forced_tier ?? (config.tier_locked ? prev.effective_tier : prev.detected_tier);
    const allScenes = get().showState.scenes;
    const explicitTierSceneIds = resolveTierSceneIds(
      allScenes,
      get().showState.bank_energy_tiers,
      activeProfile,
      effectiveTier,
    );
    const hasExplicitTags =
      Object.keys(get().showState.bank_energy_tiers ?? {}).length > 0;
    const usableSceneIds = allScenes
      .filter((sc) => (sc.block_refs?.length ?? 0) > 0 || Boolean(sc.timeline_ref))
      .map((sc) => sc.id);
    const proceduralByTier: Record<EnergyTier, string[]> = {
      silence: ["__auto_idle_warm"],
      low: ["__auto_low_drift", "__auto_low_breathe"],
      medium: ["__auto_med_wave", "__auto_med_chase", "__auto_med_sweep"],
      high: ["__auto_high_chase", "__auto_high_radial", "__auto_high_pulse"],
    };
    const tierSceneIds =
      explicitTierSceneIds.length > 0 || hasExplicitTags
        ? explicitTierSceneIds
        : usableSceneIds.length > 0
          ? usableSceneIds
          : get().showState.patch.length > 0
            ? proceduralByTier[effectiveTier]
            : [];
    const colorSceneIds = resolveColorSceneIds(
      allScenes,
      get().showState.autopilot_color_banks,
    );
    let nextSceneId = prev.current_scene_id;
    let nextColorSceneId = prev.current_color_scene_id ?? null;
    let nextPaletteId = prev.current_palette_id;
    if (config.enabled) {
      const rule = activeProfile[effectiveTier];
      if (tierSceneIds.length > 0 && (!nextSceneId || !tierSceneIds.includes(nextSceneId))) {
        nextSceneId = tierSceneIds[0];
      } else if (tierSceneIds.length === 0) {
        nextSceneId = null;
      }
      if (effectiveTier === "silence" && !nextSceneId) {
        nextColorSceneId = null;
        nextPaletteId = null;
      } else if (rule.keep_baked_scene_colors) {
        nextColorSceneId = null;
        nextPaletteId = null;
      } else if (colorSceneIds.length > 0) {
        if (!nextColorSceneId || !colorSceneIds.includes(nextColorSceneId)) {
          nextColorSceneId = colorSceneIds[0];
        }
        nextPaletteId = null;
      } else if (rule.palette_ids.length > 0) {
        nextColorSceneId = null;
        if (!nextPaletteId || !rule.palette_ids.includes(nextPaletteId)) {
          nextPaletteId = rule.palette_ids[0];
        }
      } else if (!hasExplicitTags && get().showState.patch.length > 0) {
        nextColorSceneId = null;
        const showPals = get().showState.color_palettes;
        nextPaletteId = showPals[0]?.id ?? "__auto_pal_warm";
      } else {
        nextColorSceneId = null;
        nextPaletteId = null;
      }
    } else {
      nextSceneId = null;
      nextColorSceneId = null;
      nextPaletteId = null;
    }
    const shouldAutoAudio = config.enabled && config.forced_tier === null;
    const shouldAutoStopAudio = !config.enabled && prev.enabled;
    set((state) => ({
      liveAudioConfig: shouldAutoAudio
        ? {
            ...state.liveAudioConfig,
            enabled: true,
            auto_gain: true,
            beat_sync_enabled: state.externalSync.source === "internal",
          }
        : shouldAutoStopAudio
          ? {
              ...state.liveAudioConfig,
              enabled: false,
            }
          : state.liveAudioConfig,
      autopilotStatus: {
        ...prev,
        enabled: config.enabled,
        paused_by_manual: config.resume_if_paused ? false : prev.paused_by_manual,
        color_paused_by_manual: config.resume_if_paused
          ? false
          : (prev.color_paused_by_manual ?? false),
        active_profile_id: activeProfile.id,
        effective_tier: effectiveTier,
        tier_locked: config.tier_locked,
        forced_tier: config.forced_tier,
        current_scene_id: nextSceneId,
        current_color_scene_id: nextColorSceneId,
        current_palette_id: nextPaletteId,
        phrase_duration_beats: config.enabled
          ? activeProfile[effectiveTier].effect_rotate_beats || 16
          : null,
        upcoming_scene_ids: config.enabled
          ? tierSceneIds.filter((id) => id !== nextSceneId).slice(0, 5)
          : [],
      },
    }));
  },


  triggerAutoPilotNext: async (kind) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "trigger_autopilot_next_command",
        { kind, tSec: null },
        "Failed to advance Auto-Pilot selection",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const st = get().autopilotStatus;
    const profiles = get().showState.energy_profiles ?? [];
    const prof =
      profiles.find((p) => p.id === st.active_profile_id) ??
      profiles[0] ??
      createDefaultEnergyProfile("ep_default", "Auto-Pilot");
    const rule = prof[st.effective_tier];
    const tierSceneIds = resolveTierSceneIds(
      get().showState.scenes,
      get().showState.bank_energy_tiers,
      prof,
      st.effective_tier,
    );
    const colorSceneIds = resolveColorSceneIds(
      get().showState.scenes,
      get().showState.autopilot_color_banks,
    );
    let nextScene = st.current_scene_id;
    let nextColorScene = st.current_color_scene_id ?? null;
    let nextPalette = st.current_palette_id;
    if ((kind === "scene" || kind === "both") && tierSceneIds.length > 0) {
      const idx = tierSceneIds.indexOf(nextScene ?? "");
      nextScene = tierSceneIds[(idx + 1) % tierSceneIds.length];
    } else if (kind === "prev_scene" && tierSceneIds.length > 0) {
      const idx = tierSceneIds.indexOf(nextScene ?? "");
      nextScene =
        idx > 0
          ? tierSceneIds[idx - 1]
          : tierSceneIds[tierSceneIds.length - 1];
    }
    if ((kind === "color" || kind === "both") && !rule.keep_baked_scene_colors) {
      if (colorSceneIds.length > 0) {
        const idx = colorSceneIds.indexOf(nextColorScene ?? "");
        nextColorScene = colorSceneIds[(idx + 1) % colorSceneIds.length];
      } else if (rule.palette_ids.length > 0) {
        const idx = rule.palette_ids.indexOf(nextPalette ?? "");
        nextPalette = rule.palette_ids[(idx + 1) % rule.palette_ids.length];
      }
    }
    const curIdx = tierSceneIds.indexOf(nextScene ?? "");
    const upcoming: string[] = [];
    if (tierSceneIds.length > 1) {
      const maxQ = Math.min(5, tierSceneIds.length - 1);
      for (let k = 1; k <= maxQ; k++) {
        upcoming.push(
          tierSceneIds[(Math.max(0, curIdx) + k) % tierSceneIds.length],
        );
      }
    }
    set({
      autopilotStatus: {
        ...st,
        paused_by_manual: false,
        color_paused_by_manual:
          kind === "color" || kind === "both"
            ? false
            : (st.color_paused_by_manual ?? false),
        current_scene_id: nextScene,
        current_color_scene_id: nextColorScene,
        current_palette_id: nextPalette,
        phrase_duration_beats: rule.effect_rotate_beats || 16,
        upcoming_scene_ids: upcoming,
      },
    });
  },


  promoteAutoPilotScene: async (sceneId) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "promote_autopilot_scene_command",
        { sceneId, tSec: null },
        "Failed to promote queued Auto-Pilot scene",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    const st = get().autopilotStatus;
    const profiles = get().showState.energy_profiles ?? [];
    const prof =
      profiles.find((p) => p.id === st.active_profile_id) ??
      profiles[0] ??
      createDefaultEnergyProfile("ep_default", "Auto-Pilot");
    const tierSceneIds = resolveTierSceneIds(
      get().showState.scenes,
      get().showState.bank_energy_tiers,
      prof,
      st.effective_tier,
    );
    const curIdx = tierSceneIds.indexOf(sceneId);
    const upcoming = tierSceneIds
      .filter((id) => id !== sceneId)
      .slice(0, 5);
    if (curIdx >= 0 && tierSceneIds.length > 1) {
      upcoming.length = 0;
      const maxQ = Math.min(5, tierSceneIds.length - 1);
      for (let k = 1; k <= maxQ; k++) {
        upcoming.push(tierSceneIds[(curIdx + k) % tierSceneIds.length]);
      }
    }
    set({
      autopilotStatus: {
        ...st,
        paused_by_manual: false,
        current_scene_id: sceneId,
        upcoming_scene_ids: upcoming,
      },
    });
  },


  setExternalSyncSource: async (source) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_external_sync_source_command",
        { source },
        "Failed to switch external sync source",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => ({
      externalSync: {
        ...state.externalSync,
        source,
        locked: false,
      },
    }));
  },


  setLiveIoSubTab: (tab) => set({ liveIoSubTab: tab }),


  applyMidiPreset: async (presetId, replaceExisting = true) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<ShowSnapshotDto>(
        "apply_midi_preset_command",
        { presetId, replaceExisting },
        "Failed to apply MIDI controller preset",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyShowSnapshot(snap);
      return;
    }
    set((state) => {
      const generated = buildMidiControllerPreset(
        presetId,
        state.showState.scenes.map((s) => s.id),
        state.showState.groups.map((g) => g.id),
        (state.showState.hazer_lanes ?? []).map((h) => h.id),
      );
      const existing = state.showState.midi_mappings ?? [];
      const next = replaceExisting
        ? generated
        : [
            ...existing.filter((e) => !generated.some((g) => g.id === e.id)),
            ...generated,
          ];
      return {
        showState: { ...state.showState, midi_mappings: next },
        midiStatus: { ...state.midiStatus, pending_pickups: [] },
        isDirty: true,
        patchToast: `Applied MIDI preset (${next.length} bindings)`,
      };
    });
  },


  setMidiBank: async (bank) => {
    const clamped = Math.max(0, Math.min(MAX_MIDI_BANKS - 1, Math.round(bank)));
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_midi_bank_command",
        { bank: clamped },
        "Failed to switch MIDI bank",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => ({
      midiStatus: {
        ...state.midiStatus,
        active_bank: clamped,
        pending_pickups: [],
      },
    }));
  },


  setMidiSoftTakeover: async (enabled) => {
    if (isTauriEnvironment()) {
      const snap = await invokeSafe<EngineSnapshotDto>(
        "set_midi_soft_takeover_command",
        { enabled },
        "Failed to toggle MIDI soft-takeover",
        (msg) => set({ patchToast: msg }),
      );
      if (snap) get().applyEngineSnapshot(snap);
      return;
    }
    set((state) => ({
      midiStatus: {
        ...state.midiStatus,
        soft_takeover_enabled: enabled,
        pending_pickups: enabled ? state.midiStatus.pending_pickups ?? [] : [],
      },
    }));
  },

  };
}
