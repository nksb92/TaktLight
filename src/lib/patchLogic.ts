import type { UniverseConfig } from "../store/useTaktStore";
import type {
  EnergyProfileDef,
  EnergyTier,
  HazerLaneDef,
  LiveColorListDef,
  LiveFaderDef,
  LiveTabDef,
  MidiBindingDef,
} from "./liveControlLogic";
import type {
  BeamPaletteDef,
  PositionPaletteDef,
  StageBounds,
} from "./movingHeadLogic";
import type {
  ColorPaletteDef,
  DimmerPaletteDef,
  FxBlockDef,
  SceneDef,
  TimelineDef,
} from "./mixerLogic";

export type WhiteMode = "replace" | "add" | "off";
export type FixtureRole = "wash" | "pixel_bar" | "blinder" | "strobe";

export const FIXTURE_ROLES: readonly FixtureRole[] = [
  "wash",
  "pixel_bar",
  "blinder",
  "strobe",
] as const;

export function parseFixtureRole(raw: string | null | undefined): FixtureRole | null {
  if (!raw) return null;
  switch (raw.trim().toLowerCase()) {
    case "wash":
      return "wash";
    case "pixel_bar":
    case "pixelbar":
    case "pixel":
      return "pixel_bar";
    case "blinder":
      return "blinder";
    case "strobe":
      return "strobe";
    default:
      return null;
  }
}

export function formatFixtureRoleLabel(role: FixtureRole | null | undefined): string {
  switch (role) {
    case "wash":
      return "Wash";
    case "pixel_bar":
      return "Pixel Bar";
    case "blinder":
      return "Blinder";
    case "strobe":
      return "Strobe";
    default:
      return "Unassigned (Global)";
  }
}

export function formatFixtureRoleShortBadge(role: FixtureRole): string {
  switch (role) {
    case "wash":
      return "WASH";
    case "pixel_bar":
      return "PIXEL";
    case "blinder":
      return "BLIND";
    case "strobe":
      return "STRB";
  }
}

export function suggestFixtureRole(
  oflCategories: readonly string[],
  cellCount: number,
  hasHardwareShutter: boolean,
  hasColor: boolean,
): FixtureRole | null {
  const lower = oflCategories.map((c) => c.trim().toLowerCase());
  if (lower.some((c) => c.includes("strobe"))) return "strobe";
  if (lower.some((c) => c.includes("blinder"))) return "blinder";
  if (
    lower.some((c) => c.includes("pixel") || c.includes("matrix") || c.includes("bar")) ||
    cellCount >= 4
  ) {
    return "pixel_bar";
  }
  if (
    lower.some(
      (c) =>
        c.includes("wash") ||
        c.includes("color changer") ||
        c.includes("dimmer") ||
        c.includes("par") ||
        c.includes("flood"),
    )
  ) {
    return "wash";
  }
  if (hasColor) return "wash";
  if (hasHardwareShutter) return "strobe";
  return null;
}

export type OrderRuleStr =
  | "linear"
  | "reverse"
  | "center_out"
  | "mirror"
  | "odd_even"
  | "random"
  | `blocks(${number})`;

export interface GridPos {
  x: number;
  y: number;
  rotation: number;
  scale_x: number;
  scale_y: number;
}

export interface FixtureCalibration {
  gamma: number;
  min_dimmer_dmx: number;
  max_dimmer_dmx: number;
  white_mode: WhiteMode;
  white_gain: number;
}

export interface FixtureInstance {
  id: string;
  profile: string;
  mode: string;
  name: string;
  universe: number;
  address: number;
  channel_count: number;
  grid_pos: GridPos;
  calibration: FixtureCalibration;
  role?: FixtureRole | null;
  stage_bounds?: StageBounds;
}

export interface CompiledCell {
  fixture_index: number;
  fixture_id: string;
  cell_index: number;
  pixel_key: string;
  canvas_xy: [number, number];
}

export interface FixtureGroupDef {
  id: string;
  name: string;
  order: OrderRuleStr;
  targets: string[];
}

export interface GroupMixerStripDto {
  dimmer: number;
  hue_shift_deg: number;
  saturation: number;
  strobe_enabled: boolean;
  strobe_hz: number;
  mode: string;
}

export interface ShowStateDto {
  version: string;
  name: string;
  bpm: number;
  read_only_newer_version: boolean;
  network_outputs: {
    frame_rate_hz: number;
    adapter: string;
    subnet: string | null;
    offline_fallback: boolean;
    artsync: boolean;
    universes: UniverseConfig[];
  };
  color_palettes: ColorPaletteDef[];
  dimmer_palettes: DimmerPaletteDef[];
  position_palettes?: PositionPaletteDef[];
  beam_palettes?: BeamPaletteDef[];
  patch: FixtureInstance[];
  groups: FixtureGroupDef[];
  fx_library: FxBlockDef[];
  scenes: SceneDef[];
  timelines: TimelineDef[];
  bank_colors?: Record<string, string>;
  bank_energy_tiers?: Record<string, EnergyTier>;
  autopilot_color_banks?: string[];
  key_bindings?: Record<string, string>;
  group_mixer_strips?: Record<string, GroupMixerStripDto>;
  midi_mappings?: MidiBindingDef[];
  energy_profiles?: EnergyProfileDef[];
  hazer_lanes?: HazerLaneDef[];
  live_faders?: LiveFaderDef[];
  color_lists?: LiveColorListDef[];
  live_main_color?: string;
  live_accent_color?: string;
  active_color_list_id?: string | null;
  live_tabs?: LiveTabDef[];
}

export interface UniverseSegment {
  universe: number;
  startAddress: number;
  endAddress: number;
  channelOffsetStart: number;
}

export interface PlacementPreview {
  universe: number;
  address: number;
  wasSplit: boolean;
  tailEndAddress: number | null;
  collidesDirectly: boolean;
  toastMessage: string;
  autoCreateUniverses: UniverseConfig[];
  crossProtocolWarning: boolean;
}

export function defaultCalibration(): FixtureCalibration {
  return {
    gamma: 2.2,
    min_dimmer_dmx: 0,
    max_dimmer_dmx: 255,
    white_mode: "replace",
    white_gain: 1.0,
  };
}

export function getFixtureFootprint(inst: FixtureInstance): {
  head: UniverseSegment;
  tail: UniverseSegment | null;
} {
  const count = Math.max(1, Math.min(512, inst.channel_count));
  const end = inst.address + count - 1;
  if (end <= 512) {
    return {
      head: {
        universe: inst.universe,
        startAddress: inst.address,
        endAddress: end,
        channelOffsetStart: 0,
      },
      tail: null,
    };
  }
  const headLen = 512 - inst.address + 1;
  const tailLen = count - headLen;
  return {
    head: {
      universe: inst.universe,
      startAddress: inst.address,
      endAddress: 512,
      channelOffsetStart: 0,
    },
    tail: {
      universe: inst.universe + 1,
      startAddress: 1,
      endAddress: tailLen,
      channelOffsetStart: headLen,
    },
  };
}

export function getUniverseOccupiedMask(
  instances: FixtureInstance[],
  universe: number,
  excludeFixtureId?: string,
): boolean[] {
  const mask = new Array<boolean>(512).fill(false);
  for (const inst of instances) {
    if (excludeFixtureId && inst.id === excludeFixtureId) continue;
    const fp = getFixtureFootprint(inst);
    if (fp.head.universe === universe) {
      for (let a = fp.head.startAddress; a <= fp.head.endAddress; a++) {
        mask[a - 1] = true;
      }
    }
    if (fp.tail && fp.tail.universe === universe) {
      for (let a = fp.tail.startAddress; a <= fp.tail.endAddress; a++) {
        mask[a - 1] = true;
      }
    }
  }
  return mask;
}

export function getUniverseFreeStats(
  instances: FixtureInstance[],
  universe: number,
): { freeChannels: number; largestBlock: number; occupied: boolean[] } {
  const occupied = getUniverseOccupiedMask(instances, universe);
  let freeChannels = 0;
  let largestBlock = 0;
  let run = 0;

  for (let i = 0; i < 512; i++) {
    if (!occupied[i]) {
      freeChannels += 1;
      run += 1;
      if (run > largestBlock) largestBlock = run;
    } else {
      run = 0;
    }
  }

  return { freeChannels, largestBlock, occupied };
}

export function inheritNextUniverse(
  prev: UniverseConfig,
  newId: number,
): UniverseConfig {
  if (prev.protocol.protocol === "art_net") {
    const portAddr =
      ((prev.protocol.net & 0x7f) << 8) |
      ((prev.protocol.subnet & 0x0f) << 4) |
      (prev.protocol.uni & 0x0f);
    const next = (portAddr + 1) & 0x7fff;
    return {
      id: newId,
      review_output: true,
      protocol: {
        protocol: "art_net",
        mode: prev.protocol.mode,
        net: (next >> 8) & 0x7f,
        subnet: (next >> 4) & 0x0f,
        uni: next & 0x0f,
      },
    };
  }
  if (prev.protocol.protocol === "sacn") {
    const nextSacn =
      prev.protocol.sacn_universe >= 63999 ? 1 : prev.protocol.sacn_universe + 1;
    return {
      id: newId,
      review_output: true,
      protocol: {
        protocol: "sacn",
        mode: prev.protocol.mode,
        sacn_universe: nextSacn,
        priority: prev.protocol.priority,
      },
    };
  }
  const nextPortIndex =
    prev.protocol.profile === "enttec_pro" && (prev.protocol.port_index ?? 1) === 1
      ? 2
      : 1;
  return {
    id: newId,
    review_output: true,
    protocol: {
      protocol: "usb_dmx",
      profile: prev.protocol.profile,
      device_serial: nextPortIndex === 2 ? (prev.protocol.device_serial ?? null) : null,
      port_name: nextPortIndex === 2 ? (prev.protocol.port_name ?? null) : null,
      port_index: nextPortIndex,
    },
  };
}

export function hasCrossProtocolWarning(
  a: UniverseConfig,
  b: UniverseConfig,
): boolean {
  if (a.protocol.protocol !== b.protocol.protocol) return true;
  if (a.protocol.protocol === "art_net" && b.protocol.protocol === "art_net") {
    return JSON.stringify(a.protocol.mode) !== JSON.stringify(b.protocol.mode);
  }
  if (a.protocol.protocol === "sacn" && b.protocol.protocol === "sacn") {
    return JSON.stringify(a.protocol.mode) !== JSON.stringify(b.protocol.mode);
  }
  if (a.protocol.protocol === "usb_dmx" && b.protocol.protocol === "usb_dmx") {
    return a.protocol.profile !== b.protocol.profile;
  }
  return false;
}

export function formatUniverseProtocolSublabel(config: UniverseConfig): string {
  if (config.protocol.protocol === "art_net") {
    return `Net ${config.protocol.net} Sub ${config.protocol.subnet} Uni ${config.protocol.uni}`;
  }
  if (config.protocol.protocol === "sacn") {
    return `sACN U${config.protocol.sacn_universe}`;
  }
  const profLabel =
    config.protocol.profile === "open_dmx" ? "Open DMX" : "ENTTEC Pro";
  const portSuffix =
    config.protocol.profile === "enttec_pro" && (config.protocol.port_index ?? 1) === 2
      ? " P2"
      : "";
  const target =
    config.protocol.device_serial || config.protocol.port_name || "Auto";
  return `${profLabel}${portSuffix} · ${target}`;
}

export function checkDirectCollision(
  instances: FixtureInstance[],
  universe: number,
  address: number,
  channelCount: number,
  excludeFixtureId?: string,
): boolean {
  if (address < 1 || address > 512) return true;
  const temp: FixtureInstance = {
    id: "__probe",
    profile: "",
    mode: "",
    name: "",
    universe,
    address,
    channel_count: channelCount,
    grid_pos: { x: 0.5, y: 0.5, rotation: 0, scale_x: 0.3, scale_y: 0.05 },
    calibration: defaultCalibration(),
  };
  const fp = getFixtureFootprint(temp);
  const occHead = getUniverseOccupiedMask(
    instances,
    fp.head.universe,
    excludeFixtureId,
  );
  for (let a = fp.head.startAddress; a <= fp.head.endAddress; a++) {
    if (occHead[a - 1]) return true;
  }
  if (fp.tail) {
    const occTail = getUniverseOccupiedMask(
      instances,
      fp.tail.universe,
      excludeFixtureId,
    );
    for (let a = fp.tail.startAddress; a <= fp.tail.endAddress; a++) {
      if (occTail[a - 1]) return true;
    }
  }
  return false;
}

function ensureUniverseMap(
  targetId: number,
  map: Map<number, UniverseConfig>,
  created: UniverseConfig[],
): UniverseConfig {
  const existing = map.get(targetId);
  if (existing) return existing;
  let cur = Math.max(0, ...map.keys());
  if (cur === 0) {
    const u1: UniverseConfig = {
      id: 1,
      review_output: true,
      protocol: {
        protocol: "art_net",
        mode: { mode: "broadcast" },
        net: 0,
        subnet: 0,
        uni: 0,
      },
    };
    map.set(1, u1);
    created.push(u1);
    cur = 1;
  }
  while (cur < targetId) {
    const prev = map.get(cur)!;
    const nextCfg = inheritNextUniverse(prev, cur + 1);
    map.set(cur + 1, nextCfg);
    created.push(nextCfg);
    cur += 1;
  }
  return map.get(targetId)!;
}

function pad3(n: number): string {
  return String(n).padStart(3, "0");
}

export function previewPlacement(
  instances: FixtureInstance[],
  universes: UniverseConfig[],
  fixtureName: string,
  startUniverse: number,
  requestedAddress: number,
  channelCount: number,
  rolloverOn: boolean,
  excludeFixtureId?: string,
): PlacementPreview {
  const collidesDirectly = checkDirectCollision(
    instances,
    startUniverse,
    requestedAddress,
    channelCount,
    excludeFixtureId,
  );

  const uniMap = new Map<number, UniverseConfig>(
    universes.map((u) => [u.id, u]),
  );
  const maxConfigured = Math.max(1, ...uniMap.keys());
  const scanLimit = Math.max(maxConfigured, startUniverse);

  for (let u = startUniverse; u <= scanLimit; u++) {
    const minAddr = u === startUniverse ? requestedAddress : 1;
    const occU = getUniverseOccupiedMask(instances, u, excludeFixtureId);

    let cursor = minAddr;
    while (cursor <= 512) {
      while (cursor <= 512 && occU[cursor - 1]) cursor++;
      if (cursor > 512) break;

      const runStart = cursor;
      while (cursor <= 512 && !occU[cursor - 1]) cursor++;
      const runEnd = cursor - 1;
      const runLen = runEnd - runStart + 1;

      if (runLen >= channelCount) {
        const autoCreated: UniverseConfig[] = [];
        ensureUniverseMap(u, uniMap, autoCreated);
        const moved = !(u === startUniverse && runStart === requestedAddress);
        return {
          universe: u,
          address: runStart,
          wasSplit: false,
          tailEndAddress: null,
          collidesDirectly,
          autoCreateUniverses: autoCreated,
          crossProtocolWarning: false,
          toastMessage: moved
            ? `${fixtureName} moved to U${u}.${pad3(runStart)}`
            : `${fixtureName} patched at U${u}.${pad3(runStart)}`,
        };
      }

      if (rolloverOn && runEnd === 512) {
        const tailLen = channelCount - runLen;
        const occNext = getUniverseOccupiedMask(
          instances,
          u + 1,
          excludeFixtureId,
        );
        const tailFits = occNext.slice(0, tailLen).every((occ) => !occ);
        if (tailFits) {
          const autoCreated: UniverseConfig[] = [];
          const cfgU = ensureUniverseMap(u, uniMap, autoCreated);
          const cfgNext = ensureUniverseMap(u + 1, uniMap, autoCreated);
          const crossWarning = hasCrossProtocolWarning(cfgU, cfgNext);
          return {
            universe: u,
            address: runStart,
            wasSplit: true,
            tailEndAddress: tailLen,
            collidesDirectly,
            autoCreateUniverses: autoCreated,
            crossProtocolWarning: crossWarning,
            toastMessage: `${fixtureName} split: U${u}.${pad3(runStart)} to U${u}.512 + U${u + 1}.001 to U${u + 1}.${pad3(tailLen)}`,
          };
        }
      }
    }
  }

  const newU = scanLimit + 1;
  const autoCreated: UniverseConfig[] = [];
  ensureUniverseMap(newU, uniMap, autoCreated);
  return {
    universe: newU,
    address: 1,
    wasSplit: false,
    tailEndAddress: null,
    collidesDirectly,
    autoCreateUniverses: autoCreated,
    crossProtocolWarning: false,
    toastMessage: `${fixtureName} moved to U${newU}.001`,
  };
}

/** Deterministic 32-bit integer hash matching Rust `show::spatial::hash_u32` bit-for-bit. */
export function hashU32(x: number): number {
  let h = x >>> 0;
  h = Math.imul(h, 0x27d4eb2d) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h >>> 0;
}

export function normalizeOrderRule(rule: unknown): OrderRuleStr {
  if (typeof rule === "string") {
    const trimmed = rule.trim();
    if (
      trimmed === "linear" ||
      trimmed === "reverse" ||
      trimmed === "center_out" ||
      trimmed === "mirror" ||
      trimmed === "odd_even" ||
      trimmed === "random" ||
      /^blocks\(\d+\)$/.test(trimmed)
    ) {
      return trimmed as OrderRuleStr;
    }
    return "linear";
  }
  if (rule && typeof rule === "object" && "blocks" in rule) {
    const rawK = Number((rule as { blocks?: unknown }).blocks);
    if (Number.isFinite(rawK) && rawK >= 1) {
      return `blocks(${Math.max(1, Math.round(rawK))})` as OrderRuleStr;
    }
  }
  return "linear";
}

export function computeOrderU(
  rule: OrderRuleStr | unknown,
  index: number,
  count: number,
): number {
  if (count <= 1 || index >= count) return 0;
  const maxIdx = count - 1;
  const c = maxIdx / 2;
  const normalized = normalizeOrderRule(rule);

  if (normalized === "linear") return index / maxIdx;
  if (normalized === "reverse") return 1 - index / maxIdx;
  if (normalized === "center_out") return Math.abs(index - c) / c;
  if (normalized === "mirror") return 1 - Math.abs(index - c) / c;
  if (normalized === "odd_even") return index % 2;
  if (normalized === "random") {
    const h = hashU32(Math.imul((index + 1) >>> 0, 0x9e3779b1) >>> 0);
    return h / 0xffffffff;
  }

  const match = normalized.match(/^blocks\((\d+)\)$/);
  if (match) {
    const k = Math.max(1, Number(match[1]));
    const numBlocks = Math.ceil(count / k);
    if (numBlocks <= 1) return 0;
    return Math.floor(index / k) / (numBlocks - 1);
  }
  return index / maxIdx;
}

export function expandTargetRange(
  targetRef: string,
  cellCount: number,
): number[] {
  if (cellCount <= 0) return [];
  const trimmed = targetRef.trim();
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx === -1) {
    return Array.from({ length: cellCount }, (_, i) => i);
  }
  const rangePart = trimmed.slice(colonIdx + 1).trim();
  if (rangePart.includes("..")) {
    const [sStr, eStr] = rangePart.split("..");
    const start = Number(sStr);
    const end = Number(eStr);
    if (!Number.isInteger(start) || !Number.isInteger(end)) return [];
    const out: number[] = [];
    if (start <= end) {
      for (let i = start; i <= end; i++) {
        if (i >= 0 && i < cellCount) out.push(i);
      }
    } else {
      for (let i = start; i >= end; i--) {
        if (i >= 0 && i < cellCount) out.push(i);
      }
    }
    return out;
  }
  const single = Number(rangePart);
  return Number.isInteger(single) && single >= 0 && single < cellCount
    ? [single]
    : [];
}

export function resolveUniverseDisplayConfig(
  universes: UniverseConfig[],
  targetId: number,
): { config: UniverseConfig; isPreview: boolean } {
  const existing = universes.find((u) => u.id === targetId);
  if (existing) return { config: existing, isPreview: false };

  const sorted = [...universes].sort((a, b) => a.id - b.id);
  let base: UniverseConfig =
    sorted[sorted.length - 1] ?? {
      id: 1,
      review_output: false,
      protocol: {
        protocol: "art_net",
        mode: { mode: "broadcast" },
        net: 0,
        subnet: 0,
        uni: 0,
      },
    };
  let curId = base.id;
  while (curId < targetId) {
    base = inheritNextUniverse(base, curId + 1);
    curId += 1;
  }
  return { config: { ...base, review_output: false }, isPreview: true };
}

export function compactCellTargets(
  cells: Array<{ fixture_id: string; cell_index: number }>,
): string[] {
  const byFixture = new Map<string, Set<number>>();
  const order: string[] = [];
  for (const c of cells) {
    let set = byFixture.get(c.fixture_id);
    if (!set) {
      set = new Set<number>();
      byFixture.set(c.fixture_id, set);
      order.push(c.fixture_id);
    }
    set.add(c.cell_index);
  }
  const targets: string[] = [];
  for (const fxId of order) {
    const sorted = Array.from(byFixture.get(fxId)!).sort((a, b) => a - b);
    let i = 0;
    while (i < sorted.length) {
      const start = sorted[i];
      let end = start;
      while (i + 1 < sorted.length && sorted[i + 1] === end + 1) {
        i += 1;
        end = sorted[i];
      }
      targets.push(start === end ? `${fxId}:${start}` : `${fxId}:${start}..${end}`);
      i += 1;
    }
  }
  return targets;
}

export function transformCellUv(
  gridPos: GridPos,
  localUv: [number, number],
): [number, number] {
  const sx = localUv[0] * gridPos.scale_x;
  const sy = localUv[1] * gridPos.scale_y;
  const rad = (gridPos.rotation * Math.PI) / 180;
  const sinR = Math.sin(rad);
  const cosR = Math.cos(rad);
  const rx = sx * cosR - sy * sinR;
  const ry = sx * sinR + sy * cosR;
  return [gridPos.x + rx, gridPos.y + ry];
}

export type ModeSwitchStrategy =
  | "strict"
  | "shift_following"
  | "move_to_next_free";

export interface ModeSwitchConflictFixture {
  id: string;
  name: string;
  universe: number;
  address: number;
}

export interface ModeSwitchConflict {
  overflowsUniverseBoundary: boolean;
  collidingFixtures: ModeSwitchConflictFixture[];
}

export interface ModeSwitchPlan {
  targetUniverse: number;
  targetAddress: number;
  shiftedFixtures: Array<{
    id: string;
    beforeUniverse: number;
    beforeAddress: number;
    afterUniverse: number;
    afterAddress: number;
  }>;
  autoCreateUniverses: UniverseConfig[];
  crossProtocolWarning: boolean;
}

export type ModeSwitchOutcome =
  | { kind: "ready"; plan: ModeSwitchPlan }
  | { kind: "conflict"; conflict: ModeSwitchConflict };

function footprintsOverlap(
  a: ReturnType<typeof getFixtureFootprint>,
  b: ReturnType<typeof getFixtureFootprint>,
): boolean {
  const segsA = a.tail ? [a.head, a.tail] : [a.head];
  const segsB = b.tail ? [b.head, b.tail] : [b.head];
  for (const sa of segsA) {
    for (const sb of segsB) {
      if (
        sa.universe === sb.universe &&
        sa.startAddress <= sb.endAddress &&
        sb.startAddress <= sa.endAddress
      ) {
        return true;
      }
    }
  }
  return false;
}

export function planModeSwitchLocally(
  instances: FixtureInstance[],
  universes: UniverseConfig[],
  fixtureId: string,
  newChannelCount: number,
  strategy: ModeSwitchStrategy,
  rolloverSplitOn: boolean,
): ModeSwitchOutcome | null {
  const clampedCount = Math.max(1, Math.min(512, Math.trunc(newChannelCount)));
  const fx = instances.find((f) => f.id === fixtureId);
  if (!fx) return null;

  const overflowsBoundary =
    fx.address + clampedCount - 1 > 512 && !rolloverSplitOn;
  const resizedFx: FixtureInstance = { ...fx, channel_count: clampedCount };
  const newFp = getFixtureFootprint(resizedFx);

  const colliding: ModeSwitchConflictFixture[] = instances
    .filter(
      (other) =>
        other.id !== fixtureId &&
        footprintsOverlap(newFp, getFixtureFootprint(other)),
    )
    .map((other) => ({
      id: other.id,
      name: other.name,
      universe: other.universe,
      address: other.address,
    }))
    .sort(
      (a, b) =>
        a.universe - b.universe ||
        a.address - b.address ||
        a.id.localeCompare(b.id),
    );

  if (!overflowsBoundary && colliding.length === 0) {
    const autoCreate: UniverseConfig[] = [];
    const workingUnis = [...universes];
    const ensureUni = (id: number) => {
      let existing = workingUnis.find((u) => u.id === id);
      if (existing) return existing;
      const { config } = resolveUniverseDisplayConfig(workingUnis, id);
      existing = { ...config, id, review_output: true };
      workingUnis.push(existing);
      autoCreate.push(existing);
      return existing;
    };
    const cfgHead = ensureUni(newFp.head.universe);
    let crossWarn = false;
    if (newFp.tail) {
      const cfgTail = ensureUni(newFp.tail.universe);
      crossWarn = hasCrossProtocolWarning(cfgHead, cfgTail);
    }
    return {
      kind: "ready",
      plan: {
        targetUniverse: fx.universe,
        targetAddress: fx.address,
        shiftedFixtures: [],
        autoCreateUniverses: autoCreate,
        crossProtocolWarning: crossWarn,
      },
    };
  }

  if (strategy === "strict") {
    return {
      kind: "conflict",
      conflict: {
        overflowsUniverseBoundary: overflowsBoundary,
        collidingFixtures: colliding,
      },
    };
  }

  if (strategy === "move_to_next_free") {
    const outcome = previewPlacement(
      instances,
      universes,
      fx.name,
      fx.universe,
      fx.address,
      clampedCount,
      rolloverSplitOn,
      fixtureId,
    );
    return {
      kind: "ready",
      plan: {
        targetUniverse: outcome.universe,
        targetAddress: outcome.address,
        shiftedFixtures: [],
        autoCreateUniverses: outcome.autoCreateUniverses,
        crossProtocolWarning: outcome.crossProtocolWarning,
      },
    };
  }

  // shift_following
  if (overflowsBoundary) {
    return {
      kind: "conflict",
      conflict: {
        overflowsUniverseBoundary: true,
        collidingFixtures: colliding,
      },
    };
  }

  const workingUnis = [...universes];
  const autoCreate: UniverseConfig[] = [];
  const ensureUni = (id: number) => {
    let existing = workingUnis.find((u) => u.id === id);
    if (existing) return existing;
    const { config } = resolveUniverseDisplayConfig(workingUnis, id);
    existing = { ...config, id, review_output: true };
    workingUnis.push(existing);
    autoCreate.push(existing);
    return existing;
  };
  const cfgHead = ensureUni(newFp.head.universe);
  let crossWarn = false;
  if (newFp.tail) {
    const cfgTail = ensureUni(newFp.tail.universe);
    crossWarn = hasCrossProtocolWarning(cfgHead, cfgTail);
  }

  const placed: FixtureInstance[] = [];
  const candidates: FixtureInstance[] = [];
  for (const other of instances) {
    if (other.id === fixtureId) continue;
    const overlapsResized = footprintsOverlap(
      newFp,
      getFixtureFootprint(other),
    );
    const isFollowing =
      other.universe > fx.universe ||
      (other.universe === fx.universe && other.address >= fx.address);
    if (overlapsResized || isFollowing) {
      candidates.push({ ...other });
    } else {
      placed.push({ ...other });
    }
  }
  placed.push(resizedFx);

  candidates.sort(
    (a, b) =>
      a.universe - b.universe ||
      a.address - b.address ||
      a.id.localeCompare(b.id),
  );

  const shiftedFixtures: ModeSwitchPlan["shiftedFixtures"] = [];
  for (const cand of candidates) {
    const candFp = getFixtureFootprint(cand);
    const collides = placed.some((p) =>
      footprintsOverlap(candFp, getFixtureFootprint(p)),
    );
    if (collides) {
      const outcome = previewPlacement(
        placed,
        workingUnis,
        cand.name,
        cand.universe,
        cand.address,
        cand.channel_count,
        rolloverSplitOn,
      );
      for (const u of outcome.autoCreateUniverses) {
        if (!workingUnis.some((e) => e.id === u.id)) {
          workingUnis.push(u);
          autoCreate.push(u);
        }
      }
      if (outcome.crossProtocolWarning) crossWarn = true;
      shiftedFixtures.push({
        id: cand.id,
        beforeUniverse: cand.universe,
        beforeAddress: cand.address,
        afterUniverse: outcome.universe,
        afterAddress: outcome.address,
      });
      cand.universe = outcome.universe;
      cand.address = outcome.address;
    }
    placed.push(cand);
  }

  return {
    kind: "ready",
    plan: {
      targetUniverse: fx.universe,
      targetAddress: fx.address,
      shiftedFixtures,
      autoCreateUniverses: autoCreate,
      crossProtocolWarning: crossWarn,
    },
  };
}
