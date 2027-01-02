import {
extractAudioFileName
} from "../lib/audioEngine";
import {
DMX_UNIVERSE_CHANNELS,
encodeBinaryFrame
} from "../lib/frameDecoder";
import {
type ActiveSceneInstance,
type BeatClockAnchor,
computeBeatAt,
dmxToPerceptualU8,
evaluateSimulationLayersToDmx,
SmartControlLayer,
type TimelineDef
} from "../lib/mixerLogic";
import {
type LiveBeamOverride,
type LivePositionOverride
} from "../lib/movingHeadLogic";
import {
FixtureDetail
} from "../lib/oflBuilder";
import {
CompiledCell,
ShowStateDto
} from "../lib/patchLogic";
import type {
GroupMixerStripState,
StudioOutputMode,
TelemetrySummary,
UniverseConfig,
UsbDmxBindingStatus,
UsbDmxDeviceInfo,
UsbDmxProfile,
} from "./types";

export function hsvToHex(hueDeg: number, sat: number, val = 1): string {
  const h = (((hueDeg % 360) + 360) % 360) / 60;
  const s = Math.max(0, Math.min(1, sat));
  const v = Math.max(0, Math.min(1, val));
  const c = v * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 1) [r, g, b] = [c, x, 0];
  else if (h < 2) [r, g, b] = [x, c, 0];
  else if (h < 3) [r, g, b] = [0, c, x];
  else if (h < 4) [r, g, b] = [0, x, c];
  else if (h < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toByte = (n: number) =>
    Math.round(Math.max(0, Math.min(1, n + m)) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

export function buildGroupMixerOverlayLayers(
  strips: Record<string, GroupMixerStripState>,
  hasLiveOrSceneBase: boolean,
): SmartControlLayer[] {
  const entries = Object.entries(strips);
  if (entries.length === 0) return [];
  const layers: SmartControlLayer[] = [];
  let seq = 10000;

  const exclusiveTargets = entries
    .filter(([, st]) => st.exclusiveFlashActive || st.mode === "exclusive_full")
    .map(([id]) => id);

  if (exclusiveTargets.length > 0) {
    layers.push({
      id: "_gm_excl_blackout",
      name: "Exclusive Blackout",
      enabled: true,
      priority: 900,
      trigger_order: seq++,
      alpha: 1,
      target: "all",
      order_override: null,
      trait_spec: {
        trait_kind: "dimmer",
        op: "ltp",
        palette_ref: null,
        value_start: 0,
        value_end: 0,
      },
    });
  }

  for (const [targetId, st] of entries) {
    const isBoost =
      st.exclusiveFlashActive ||
      st.flashActive ||
      st.mode === "full" ||
      st.mode === "exclusive_full";
    const isBlackout = st.mode === "blackout" && !st.flashActive && !st.exclusiveFlashActive;

    if (isBlackout) {
      layers.push({
        id: `_gm_bo_${targetId}`,
        name: `Blackout ${targetId}`,
        enabled: true,
        priority: 910,
        trigger_order: seq++,
        alpha: 1,
        target: targetId,
        order_override: null,
        trait_spec: {
          trait_kind: "dimmer",
          op: "ltp",
          palette_ref: null,
          value_start: 0,
          value_end: 0,
        },
      });
    } else if (isBoost) {
      layers.push({
        id: `_gm_boost_${targetId}`,
        name: `Full ${targetId}`,
        enabled: true,
        priority: 915,
        trigger_order: seq++,
        alpha: 1,
        target: targetId,
        order_override: null,
        trait_spec: {
          trait_kind: "dimmer",
          op: "htp",
          palette_ref: null,
          value_start: 1,
          value_end: 1,
        },
      });
      if (!hasLiveOrSceneBase && st.hueShiftDeg === 0 && st.saturation >= 0.99) {
        layers.push({
          id: `_gm_boost_col_${targetId}`,
          name: `Full White ${targetId}`,
          enabled: true,
          priority: 914,
          trigger_order: seq++,
          alpha: 1,
          target: targetId,
          order_override: null,
          trait_spec: {
            trait_kind: "color",
            op: "htp",
            palette_ref: null,
            hex_start: "#FFFFFF",
            hex_end: "#FFFFFF",
          },
        });
      }
    } else if (st.dimmer < 0.999) {
      layers.push({
        id: `_gm_dim_${targetId}`,
        name: `Dimmer ${targetId}`,
        enabled: true,
        priority: 912,
        trigger_order: seq++,
        alpha: 1,
        target: targetId,
        order_override: null,
        trait_spec: {
          trait_kind: "dimmer",
          op: "scale",
          palette_ref: null,
          value_start: st.dimmer,
          value_end: st.dimmer,
        },
      });
    }

    if (st.hueShiftDeg !== 0 || st.saturation < 0.99) {
      const hex = hsvToHex(st.hueShiftDeg, st.saturation, 1);
      layers.push({
        id: `_gm_col_${targetId}`,
        name: `Color ${targetId}`,
        enabled: true,
        priority: 918,
        trigger_order: seq++,
        alpha: 1,
        target: targetId,
        order_override: null,
        trait_spec: {
          trait_kind: "color",
          op: "ltp",
          palette_ref: null,
          hex_start: hex,
          hex_end: hex,
        },
      });
    }

    if (st.strobeEnabled) {
      layers.push({
        id: `_gm_shutter_${targetId}`,
        name: `Strobe ${targetId}`,
        enabled: true,
        priority: 920,
        trigger_order: seq++,
        alpha: 1,
        target: targetId,
        order_override: null,
        trait_spec: {
          trait_kind: "shutter",
          state: { kind: "strobe_hz", hz: st.strobeHz },
        },
      });
    }
  }

  return layers;
}

export function computeCellPreviewRgbdFromDmx(
  show: ShowStateDto,
  fixtureDetailsCache: Record<string, FixtureDetail>,
  universes: UniverseConfig[],
  universeBuffers: Uint8Array[],
  cellCountTotal: number,
): Uint8Array {
  const uniLookup = new Map<number, Uint8Array>();
  universes.forEach((u, idx) => {
    uniLookup.set(u.id, universeBuffers[idx]);
  });

  const cellPreviewRgbd = new Uint8Array(cellCountTotal * 4);
  let cellOffset = 0;
  for (const inst of show.patch) {
    const detail = fixtureDetailsCache[inst.profile];
    const mode = detail?.expanded_modes.find((m) => m.name === inst.mode);
    const cellCount = mode?.cells.length ?? 1;
    const channels = mode?.channels ?? [];

    let masterDimmer: number | null = null;
    for (const ch of channels) {
      if (ch.target.scope === "fixture" && ch.role.kind === "intensity") {
        const linear = inst.address + ch.dmx_offset;
        const uId = linear <= 512 ? inst.universe : inst.universe + 1;
        const addr = linear <= 512 ? linear : linear - 512;
        const rawMaster = uniLookup.get(uId)?.[addr - 1] ?? 0;
        masterDimmer = dmxToPerceptualU8(rawMaster, inst.calibration.gamma);
      }
    }

    for (let lc = 0; lc < cellCount; lc++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let w = 0;
      let cellDim: number | null = null;
      for (const ch of channels) {
        if (ch.target.scope !== "cell" || ch.target.cell_index !== lc) continue;
        const linear = inst.address + ch.dmx_offset;
        const uId = linear <= 512 ? inst.universe : inst.universe + 1;
        const addr = linear <= 512 ? linear : linear - 512;
        const val = uniLookup.get(uId)?.[addr - 1] ?? 0;
        if (ch.role.kind === "intensity") {
          cellDim = dmxToPerceptualU8(val, inst.calibration.gamma);
        }
        if (ch.role.kind === "color_intensity") {
          if (ch.role.color === "Red") r = Math.max(r, val);
          if (ch.role.color === "Green") g = Math.max(g, val);
          if (ch.role.color === "Blue") b = Math.max(b, val);
          if (ch.role.color === "White") w = Math.max(w, val);
        }
      }
      const rr = dmxToPerceptualU8(Math.min(255, r + w), inst.calibration.gamma);
      const gg = dmxToPerceptualU8(Math.min(255, g + w), inst.calibration.gamma);
      const bb = dmxToPerceptualU8(Math.min(255, b + w), inst.calibration.gamma);
      const eff =
        cellDim !== null && masterDimmer !== null
          ? Math.floor((cellDim * masterDimmer) / 255)
          : cellDim ?? masterDimmer ?? (rr > 0 || gg > 0 || bb > 0 ? 255 : 0);
      const base = (cellOffset + lc) * 4;
      if (base + 3 < cellPreviewRgbd.length) {
        cellPreviewRgbd[base] = rr;
        cellPreviewRgbd[base + 1] = gg;
        cellPreviewRgbd[base + 2] = bb;
        cellPreviewRgbd[base + 3] = eff;
      }
    }
    cellOffset += cellCount;
  }
  return cellPreviewRgbd;
}

export function synthesizeSimulationBuffer(state: {
  universes: UniverseConfig[];
  parkedChannels: Record<string, number>;
  grandMaster: number;
  blackout: boolean;
  liveLayers: SmartControlLayer[];
  activeScenes: ActiveSceneInstance[];
  studioOutputMode: StudioOutputMode;
  selectedSceneId: string | null;
  groupMixerStrips: Record<string, GroupMixerStripState>;
  _simBeatClock: BeatClockAnchor;
  activeTimelineId: string | null;
  timelinePlaying: boolean;
  timelinePlayheadSec: number;
  _simTimelineAnchorTSec: number;
  latencyOffsetMs: number;
  telemetry: TelemetrySummary;
  jitterSamplesUs: number[];
  showState: ShowStateDto;
  compiledCells: CompiledCell[];
  fixtureDetailsCache: Record<string, FixtureDetail>;
  identifiedFixtureId?: string | null;
  livePositionOverrides?: Record<string, LivePositionOverride>;
  liveBeamOverrides?: Record<string, LiveBeamOverride>;
  calibrationPreview?: import("../lib/movingHeadLogic").CalibrationPreviewRuntime | null;
  aimHighlight?: import("../lib/movingHeadLogic").AimHighlightRuntime | null;
  quickColorOverrideHex?: string | null;
  colorMixOverrides?: Array<{
    target_group: string;
    hex: string;
    trigger_order: bigint;
    release_t_sec: number | null;
  }>;
  liveFaderValues?: Record<string, number>;
}): ArrayBuffer {
  const hasBase =
    state.activeScenes.length > 0 ||
    state.liveLayers.length > 0 ||
    state.activeTimelineId !== null;
  const mixerLayers = buildGroupMixerOverlayLayers(
    state.groupMixerStrips,
    hasBase,
  );
  const combinedLiveLayers = [...state.liveLayers, ...mixerLayers];

  if (state.identifiedFixtureId) {
    combinedLiveLayers.push(
      {
        id: "__locate_dim__",
        name: "Locate Dimmer",
        enabled: true,
        priority: 999999,
        trigger_order: 999998,
        alpha: 1,
        target: state.identifiedFixtureId,
        order_override: null,
        trait_spec: {
          trait_kind: "dimmer",
          op: "ltp",
          palette_ref: null,
          value_start: 1,
          value_end: 1,
        },
      },
      {
        id: "__locate_color__",
        name: "Locate White",
        enabled: true,
        priority: 999999,
        trigger_order: 999999,
        alpha: 1,
        target: state.identifiedFixtureId,
        order_override: null,
        trait_spec: {
          trait_kind: "color",
          op: "ltp",
          palette_ref: null,
          hex_start: state.quickColorOverrideHex ?? "#FFFFFF",
          hex_end: state.quickColorOverrideHex ?? "#FFFFFF",
        },
      },
    );
  }

  if (state.aimHighlight && state.aimHighlight.focused_fixture_id) {
    const hl = state.aimHighlight;
    const mutedIds = hl.dim_others
      ? hl.group_fixture_ids.filter((id) => id !== hl.focused_fixture_id)
      : [];
    if (mutedIds.length > 0) {
      const mutedTarget = mutedIds.join(",");
      combinedLiveLayers.push(
        {
          id: "__aim_mute_master__",
          name: "Aim Highlight Mute Master",
          enabled: true,
          priority: 999999,
          trigger_order: 999990,
          alpha: 1,
          target: mutedTarget,
          order_override: null,
          trait_spec: {
            trait_kind: "master_dimmer",
            op: "ltp",
            value: 0,
          },
        },
        {
          id: "__aim_mute_dim__",
          name: "Aim Highlight Mute Dimmer",
          enabled: true,
          priority: 999999,
          trigger_order: 999991,
          alpha: 1,
          target: mutedTarget,
          order_override: null,
          trait_spec: {
            trait_kind: "dimmer",
            op: "ltp",
            palette_ref: null,
            value_start: 0,
            value_end: 0,
          },
        },
      );
    }
    combinedLiveLayers.push(
      {
        id: "__aim_hl_master__",
        name: "Aim Highlight Master",
        enabled: true,
        priority: 999999,
        trigger_order: 999992,
        alpha: 1,
        target: hl.focused_fixture_id,
        order_override: null,
        trait_spec: {
          trait_kind: "master_dimmer",
          op: "ltp",
          value: 1,
        },
      },
      {
        id: "__aim_hl_shutter__",
        name: "Aim Highlight Shutter",
        enabled: true,
        priority: 999999,
        trigger_order: 999993,
        alpha: 1,
        target: hl.focused_fixture_id,
        order_override: null,
        trait_spec: {
          trait_kind: "shutter",
          state: { kind: "open" },
        },
      },
      {
        id: "__aim_hl_dim__",
        name: "Aim Highlight Dimmer",
        enabled: true,
        priority: 999999,
        trigger_order: 999994,
        alpha: 1,
        target: hl.focused_fixture_id,
        order_override: null,
        trait_spec: {
          trait_kind: "dimmer",
          op: "ltp",
          palette_ref: null,
          value_start: 1,
          value_end: 1,
        },
      },
      {
        id: "__aim_hl_color__",
        name: "Aim Highlight White",
        enabled: true,
        priority: 999999,
        trigger_order: 999995,
        alpha: 1,
        target: hl.focused_fixture_id,
        order_override: null,
        trait_spec: {
          trait_kind: "color",
          op: "ltp",
          palette_ref: null,
          hex_start: "#FFFFFF",
          hex_end: "#FFFFFF",
        },
      },
    );
  }

  if (state.calibrationPreview && state.calibrationPreview.fixture_ids.length > 0) {
    const calTarget = state.calibrationPreview.fixture_ids.join(",");
    combinedLiveLayers.push(
      {
        id: "__cal_dim__",
        name: "Calibration Dimmer",
        enabled: true,
        priority: 999999,
        trigger_order: 999996,
        alpha: 1,
        target: calTarget,
        order_override: null,
        trait_spec: {
          trait_kind: "dimmer",
          op: "ltp",
          palette_ref: null,
          value_start: 1,
          value_end: 1,
        },
      },
      {
        id: "__cal_color__",
        name: "Calibration White",
        enabled: true,
        priority: 999999,
        trigger_order: 999997,
        alpha: 1,
        target: calTarget,
        order_override: null,
        trait_spec: {
          trait_kind: "color",
          op: "ltp",
          palette_ref: null,
          hex_start: "#FFFFFF",
          hex_end: "#FFFFFF",
        },
      },
    );
  }

  const previewSceneDef =
    state.selectedSceneId && state.studioOutputMode !== "live"
      ? state.showState.scenes.find((s) => s.id === state.selectedSceneId) ?? null
      : null;

  const scenesWithPreview = (() => {
    if (!previewSceneDef) return state.activeScenes;
    const tNow = state.telemetry.tSec;
    const filtered = state.activeScenes.filter(
      (inst) => inst.scene_id !== previewSceneDef.id,
    );
    const previewInst: ActiveSceneInstance = {
      scene_id: previewSceneDef.id,
      bank: previewSceneDef.bank,
      trigger_t_sec: tNow,
      trigger_beat: computeBeatAt(state._simBeatClock, tNow),
      trigger_order: 999999,
      fade_in_sec: 0,
      fade_out_sec: 0,
      release_t_sec: null,
      release_start_alpha: 1,
    };
    return [...filtered, previewInst];
  })();

  const dmxScenes =
    state.studioOutputMode === "edit_preview"
      ? scenesWithPreview
      : state.activeScenes;

  const sortedColorMixAll = [...(state.colorMixOverrides ?? [])]
    .filter((ov) => ov.release_t_sec === null && ov.target_group === "all")
    .sort((a, b) =>
      a.trigger_order < b.trigger_order ? -1 : a.trigger_order > b.trigger_order ? 1 : 0,
    );
  const activeColorMixAll =
    sortedColorMixAll.length > 0
      ? sortedColorMixAll[sortedColorMixAll.length - 1].hex
      : undefined;
  const effQuickColorHex = activeColorMixAll ?? state.quickColorOverrideHex ?? null;

  const simOut = evaluateSimulationLayersToDmx({
    show: state.showState,
    fixtureDetailsCache: state.fixtureDetailsCache,
    liveLayers: combinedLiveLayers,
    activeScenes: dmxScenes,
    beatClock: state._simBeatClock,
    timelineState: {
      activeTimelineId: state.activeTimelineId,
      playing: state.timelinePlaying,
      playheadSec: state.timelinePlayheadSec,
      startAnchorTSec: state._simTimelineAnchorTSec,
      latencyOffsetMs: state.latencyOffsetMs,
    },
    universes: state.universes,
    grandMaster: state.grandMaster,
    blackout: state.blackout,
    quickColorOverrideHex: effQuickColorHex,
    tSec: state.telemetry.tSec,
    livePositionOverrides: state.livePositionOverrides,
    liveBeamOverrides: state.liveBeamOverrides,
  });

  const universeBuffers = state.universes.map((uni, idx) => {
    const dmx = simOut.dmxByUniverse[idx] ?? new Uint8Array(DMX_UNIVERSE_CHANNELS);
    // Apply active Raw DMX Live Faders (0% = Released/Inactive, scaled by GM/Blackout, below Park)
    const masterScale = state.blackout ? 0 : Math.max(0, Math.min(1, state.grandMaster));
    const faders = state.showState.live_faders ?? [];
    const faderVals = state.liveFaderValues ?? {};
    for (const fader of faders) {
      if (fader.source.kind !== "raw_dmx") continue;
      const lvl = faderVals[fader.id] ?? 0;
      if (lvl <= 1e-4) continue;
      const byte = Math.max(0, Math.min(255, Math.round(lvl * 255 * masterScale)));
      for (const chRef of fader.source.channels) {
        if (chRef.universe === uni.id && chRef.channel >= 1 && chRef.channel <= 512) {
          const slot = chRef.channel - 1;
          dmx[slot] =
            fader.source.merge_mode === "ltp" ? byte : Math.max(dmx[slot], byte);
        }
      }
    }
    if (state.calibrationPreview && state.calibrationPreview.fixture_ids.length > 0) {
      const cal = state.calibrationPreview;
      for (const fx of state.showState.patch) {
        if (fx.universe !== uni.id) continue;
        if (!cal.fixture_ids.includes(fx.id)) continue;
        const detail = state.fixtureDetailsCache[fx.profile];
        const mode = detail?.expanded_modes.find((m) => m.name === fx.mode);
        if (!mode) continue;
        const mirrored = cal.mirrored_pan_fixture_ids.includes(fx.id);
        const rawPan = Math.max(0, Math.min(1, mirrored ? 1 - cal.pan : cal.pan));
        const rawTilt = Math.max(0, Math.min(1, cal.tilt));
        const p16 = Math.round(rawPan * 65535);
        const t16 = Math.round(rawTilt * 65535);
        mode.channels.forEach((ch, chIdx) => {
          const dmxAddr = fx.address + chIdx;
          if (dmxAddr < 1 || dmxAddr > 512) return;
          if (ch.role.kind === "pan") {
            dmx[dmxAddr - 1] = (p16 >> 8) & 0xff;
            if (typeof ch.fine_channel_offset === "number") {
              const fineAddr = fx.address + ch.fine_channel_offset;
              if (fineAddr >= 1 && fineAddr <= 512) {
                dmx[fineAddr - 1] = p16 & 0xff;
              }
            }
          } else if (ch.role.kind === "tilt") {
            dmx[dmxAddr - 1] = (t16 >> 8) & 0xff;
            if (typeof ch.fine_channel_offset === "number") {
              const fineAddr = fx.address + ch.fine_channel_offset;
              if (fineAddr >= 1 && fineAddr <= 512) {
                dmx[fineAddr - 1] = t16 & 0xff;
              }
            }
          }
        });
      }
    }
    for (const [key, val] of Object.entries(state.parkedChannels)) {
      const [uStr, chStr] = key.split(":");
      const uId = Number(uStr);
      const ch = Number(chStr);
      if (uId === uni.id && ch >= 1 && ch <= 512) {
        dmx[ch - 1] = val;
      }
    }
    return dmx;
  });

  let cellPreviewBuffers = universeBuffers;
  if (state.studioOutputMode === "blind" && previewSceneDef) {
    const blindOut = evaluateSimulationLayersToDmx({
      show: state.showState,
      fixtureDetailsCache: state.fixtureDetailsCache,
      liveLayers: combinedLiveLayers,
      activeScenes: scenesWithPreview,
      beatClock: state._simBeatClock,
      timelineState: {
        activeTimelineId: state.activeTimelineId,
        playing: state.timelinePlaying,
        playheadSec: state.timelinePlayheadSec,
        startAnchorTSec: state._simTimelineAnchorTSec,
        latencyOffsetMs: state.latencyOffsetMs,
      },
      universes: state.universes,
      grandMaster: state.grandMaster,
      blackout: state.blackout,
      quickColorOverrideHex: state.quickColorOverrideHex,
      tSec: state.telemetry.tSec,
    });
    cellPreviewBuffers = blindOut.dmxByUniverse;
  }

  const cellPreviewRgbd = computeCellPreviewRgbdFromDmx(
    state.showState,
    state.fixtureDetailsCache,
    state.universes,
    cellPreviewBuffers,
    state.compiledCells.length,
  );

  const samples = state.jitterSamplesUs;
  let meanUs = 22727.0;
  let maxJitterUs = 0.0;
  let p99JitterUs = 0.0;
  if (samples.length > 0) {
    meanUs = samples.reduce((acc, s) => acc + s, 0) / samples.length;
    const absJitters = samples
      .map((s) => Math.abs(s - 22727.0))
      .sort((a, b) => a - b);
    maxJitterUs = absJitters[absJitters.length - 1] ?? 0;
    const p99Idx = Math.max(
      0,
      Math.min(
        absJitters.length - 1,
        Math.ceil(0.99 * absJitters.length) - 1,
      ),
    );
    p99JitterUs = absJitters[p99Idx] ?? 0;
  }

  return encodeBinaryFrame({
    revision: state.telemetry.revision + 1n,
    tSec: state.telemetry.tSec + 0.022727,
    cellCount: state.compiledCells.length,
    droppedFrames: 0,
    meanUs,
    maxJitterUs,
    p99JitterUs,
    universes: universeBuffers,
    cellPreviewRgbd,
  });
}

export function collectShowAudioRefs(
  timelines: ReadonlyArray<TimelineDef>,
): Array<{ key: string; baseName: string; timelineIds: string[] }> {
  const byKey = new Map<string, { key: string; baseName: string; timelineIds: Set<string> }>();
  const addRef = (raw: string | null | undefined, timelineId: string) => {
    const trimmed = raw?.trim();
    if (!trimmed) return;
    const existing = byKey.get(trimmed);
    if (existing) {
      existing.timelineIds.add(timelineId);
    } else {
      byKey.set(trimmed, {
        key: trimmed,
        baseName: extractAudioFileName(trimmed),
        timelineIds: new Set([timelineId]),
      });
    }
  };
  for (const tl of timelines) {
    addRef(tl.audio_track?.file, tl.id);
    for (const tr of tl.tracks) {
      for (const clip of tr.clips) {
        addRef(clip.audio_file, tl.id);
      }
    }
  }
  return Array.from(byKey.values()).map((entry) => ({
    key: entry.key,
    baseName: entry.baseName,
    timelineIds: Array.from(entry.timelineIds),
  }));
}

export function computeSimUsbDmxBindings(
  universes: UniverseConfig[],
  devices: UsbDmxDeviceInfo[],
  preferredSerial: string | null,
  preferredPort: string | null,
  outputEnabled: boolean,
): UsbDmxBindingStatus[] {
  const usbUnis = universes.filter((u) => u.protocol.protocol === "usb_dmx");
  if (usbUnis.length === 0) return [];

  const claimedByPort = new Map<
    string,
    { profile: UsbDmxProfile; ports: Array<{ uid: number; portIndex: number }> }
  >();
  const outcomes = new Map<
    number,
    | { kind: "assigned"; dev: UsbDmxDeviceInfo }
    | { kind: "conflict"; dev: UsbDmxDeviceInfo; error: string }
    | { kind: "unresolved" }
  >();

  const canClaim = (
    portName: string,
    profile: UsbDmxProfile,
    portIndex: number,
  ): boolean => {
    const cur = claimedByPort.get(portName);
    if (!cur) return true;
    return (
      cur.profile === "enttec_pro" &&
      profile === "enttec_pro" &&
      !cur.ports.some((p) => p.portIndex === portIndex)
    );
  };

  const claim = (
    portName: string,
    profile: UsbDmxProfile,
    uid: number,
    portIndex: number,
  ) => {
    const cur = claimedByPort.get(portName);
    if (cur) {
      cur.ports.push({ uid, portIndex });
    } else {
      claimedByPort.set(portName, { profile, ports: [{ uid, portIndex }] });
    }
  };

  for (const u of usbUnis) {
    if (u.protocol.protocol !== "usb_dmx") continue;
    const proto = u.protocol;
    const portIndex = proto.port_index ?? 1;
    const isExplicit = Boolean(proto.device_serial || proto.port_name);
    if (!isExplicit) continue;

    const matched =
      (proto.device_serial &&
        devices.find(
          (d) =>
            d.serial_number?.toLowerCase() ===
            proto.device_serial?.toLowerCase(),
        )) ||
      (proto.port_name &&
        devices.find(
          (d) => d.port_name.toLowerCase() === proto.port_name?.toLowerCase(),
        )) ||
      null;
    if (!matched) {
      outcomes.set(u.id, { kind: "unresolved" });
    } else if (canClaim(matched.port_name, proto.profile, portIndex)) {
      claim(matched.port_name, proto.profile, u.id, portIndex);
      outcomes.set(u.id, { kind: "assigned", dev: matched });
    } else {
      const ownerUid =
        claimedByPort.get(matched.port_name)?.ports[0]?.uid ?? 1;
      outcomes.set(u.id, {
        kind: "conflict",
        dev: matched,
        error: `USB-DMX port conflict on ${matched.port_name}: output already claimed by Universe ${ownerUid}`,
      });
    }
  }

  for (const u of usbUnis) {
    if (u.protocol.protocol !== "usb_dmx") continue;
    const proto = u.protocol;
    if (proto.device_serial || proto.port_name) continue;
    const portIndex = proto.port_index ?? 1;
    const avail = devices.filter((d) =>
      canClaim(d.port_name, proto.profile, portIndex),
    );
    const matched =
      (preferredSerial &&
        avail.find(
          (d) =>
            d.serial_number?.toLowerCase() === preferredSerial.toLowerCase(),
        )) ||
      (preferredPort &&
        avail.find(
          (d) => d.port_name.toLowerCase() === preferredPort.toLowerCase(),
        )) ||
      avail.find(
        (d) => d.is_known_dmx_usb && d.suggested_profile === proto.profile,
      ) ||
      avail.find((d) => d.is_known_dmx_usb) ||
      avail[0] ||
      null;
    if (matched) {
      claim(matched.port_name, proto.profile, u.id, portIndex);
      outcomes.set(u.id, { kind: "assigned", dev: matched });
    } else {
      outcomes.set(u.id, { kind: "unresolved" });
    }
  }

  return usbUnis.map((u) => {
    if (u.protocol.protocol !== "usb_dmx") {
      throw new Error("unreachable");
    }
    const proto = u.protocol;
    const out = outcomes.get(u.id) ?? { kind: "unresolved" as const };
    if (out.kind === "assigned") {
      return {
        universe_id: u.id,
        profile: proto.profile,
        port_index: proto.port_index ?? 1,
        configured_serial: proto.device_serial ?? null,
        configured_port: proto.port_name ?? null,
        resolved_port: out.dev.port_name,
        resolved_serial: out.dev.serial_number ?? null,
        state: outputEnabled ? "connected" : "paused",
        last_error: null,
      };
    }
    if (out.kind === "conflict") {
      return {
        universe_id: u.id,
        profile: proto.profile,
        port_index: proto.port_index ?? 1,
        configured_serial: proto.device_serial ?? null,
        configured_port: proto.port_name ?? null,
        resolved_port: out.dev.port_name,
        resolved_serial: out.dev.serial_number ?? null,
        state: "error",
        last_error: out.error,
      };
    }
    return {
      universe_id: u.id,
      profile: proto.profile,
      port_index: proto.port_index ?? 1,
      configured_serial: proto.device_serial ?? null,
      configured_port: proto.port_name ?? null,
      resolved_port: null,
      resolved_serial: null,
      state: "disconnected",
      last_error: null,
    };
  });
}
