import type { FixtureDetail } from "./oflBuilder";

export interface StageBounds {
  pan_invert: boolean;
  tilt_invert: boolean;
  pan_tilt_swap: boolean;
  pan_min: number;
  pan_max: number;
  tilt_min: number;
  tilt_max: number;
}

export const DEFAULT_STAGE_BOUNDS: StageBounds = {
  pan_invert: false,
  tilt_invert: false,
  pan_tilt_swap: false,
  pan_min: 0,
  pan_max: 1,
  tilt_min: 0,
  tilt_max: 1,
};

export interface PositionPaletteDef {
  id: string;
  name: string;
  pan: number;
  tilt: number;
}

export interface BeamPaletteDef {
  id: string;
  name: string;
  zoom?: number | null;
  focus?: number | null;
  iris?: number | null;
  gobo_slot?: number | null;
  gobo_rotation?: number | null;
  prism?: number | null;
  prism_rotation?: number | null;
  frost?: number | null;
}

export interface LivePositionOverride {
  pan: number;
  tilt: number;
}

export interface CalibrationPreviewRuntime {
  fixture_ids: string[];
  pan: number;
  tilt: number;
  mirrored_pan_fixture_ids: string[];
}

export interface LiveBeamOverride {
  zoom?: number | null;
  focus?: number | null;
  iris?: number | null;
  gobo_slot?: number | null;
  gobo_rotation?: number | null;
  prism?: number | null;
  prism_rotation?: number | null;
  frost?: number | null;
}

export type MotionShape2D = "circle" | "figure8" | "lissajous";

export interface RdmPersonalityEntry {
  index: number;
  footprint: number;
  description: string;
}

export interface RdmDeviceInfo {
  uid: string;
  node_ip: string;
  net: number;
  subnet: number;
  uni: number;
  dmx_start_address: number | null;
  dmx_footprint: number | null;
  current_personality: number | null;
  personality_count: number | null;
  personalities: RdmPersonalityEntry[];
  model_description: string | null;
  manufacturer_label: string | null;
  device_label: string | null;
  identify_active: boolean;
  last_seen_sec: number;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export function sanitizeStageBounds(
  bounds?: Partial<StageBounds> | null,
): StageBounds {
  const b = bounds ?? DEFAULT_STAGE_BOUNDS;
  const pA = Number.isFinite(b.pan_min) ? clamp01(b.pan_min as number) : 0;
  const pB = Number.isFinite(b.pan_max) ? clamp01(b.pan_max as number) : 1;
  const tA = Number.isFinite(b.tilt_min) ? clamp01(b.tilt_min as number) : 0;
  const tB = Number.isFinite(b.tilt_max) ? clamp01(b.tilt_max as number) : 1;
  return {
    pan_invert: Boolean(b.pan_invert),
    tilt_invert: Boolean(b.tilt_invert),
    pan_tilt_swap: Boolean(b.pan_tilt_swap),
    pan_min: Math.min(pA, pB),
    pan_max: Math.max(pA, pB),
    tilt_min: Math.min(tA, tB),
    tilt_max: Math.max(tA, tB),
  };
}

export function isDefaultStageBounds(bounds?: StageBounds | null): boolean {
  if (!bounds) return true;
  return (
    !bounds.pan_invert &&
    !bounds.tilt_invert &&
    !bounds.pan_tilt_swap &&
    Math.abs(bounds.pan_min) <= 1e-6 &&
    Math.abs(bounds.pan_max - 1) <= 1e-6 &&
    Math.abs(bounds.tilt_min) <= 1e-6 &&
    Math.abs(bounds.tilt_max - 1) <= 1e-6
  );
}

export function applyStageBounds(
  bounds: StageBounds | null | undefined,
  pan: number,
  tilt: number,
): [number, number] {
  const b = sanitizeStageBounds(bounds);
  const pIn = Number.isFinite(pan) ? clamp01(pan) : 0.5;
  const tIn = Number.isFinite(tilt) ? clamp01(tilt) : 0.5;
  let uPan = b.pan_tilt_swap ? tIn : pIn;
  let uTilt = b.pan_tilt_swap ? pIn : tIn;
  if (b.pan_invert) uPan = 1 - uPan;
  if (b.tilt_invert) uTilt = 1 - uTilt;
  const physPan = clamp01(b.pan_min + uPan * (b.pan_max - b.pan_min));
  const physTilt = clamp01(b.tilt_min + uTilt * (b.tilt_max - b.tilt_min));
  return [physPan, physTilt];
}

export function quantizeLinear16Bit(norm: number): [number, number] {
  const v = clamp01(norm);
  const v16 = Math.max(0, Math.min(65535, Math.round(v * 65535)));
  return [(v16 >> 8) & 0xff, v16 & 0xff];
}

export function formatPanTiltDegrees(norm: number, maxDeg: number): string {
  const deg = clamp01(norm) * maxDeg;
  return `${deg.toFixed(1)}°`;
}

export type StageBoundCaptureEdge =
  | "pan_min"
  | "pan_max"
  | "tilt_min"
  | "tilt_max";

/**
 * Computes updated `StageBounds` when capturing a live physical jog coordinate (`rawPan`, `rawTilt`)
 * for a given edge. For symmetrically mirrored opposing-truss fixtures (`mirrored = true`),
 * Pan captures map `pan_min -> pan_max = 1 - rawPan` and `pan_max -> pan_min = 1 - rawPan`
 * with `pan_invert = true` so logical 0..1 sweeps stay mirrored across the stage centerline.
 */
export function applyCalibrationCaptureToBounds(
  current: StageBounds | null | undefined,
  edge: StageBoundCaptureEdge,
  rawPan: number,
  rawTilt: number,
  mirrored: boolean,
): StageBounds {
  const b = sanitizeStageBounds(current);
  const p = clamp01(rawPan);
  const t = clamp01(rawTilt);

  if (edge === "tilt_min") {
    return sanitizeStageBounds({
      ...b,
      tilt_min: t,
      tilt_max: Math.max(b.tilt_max, t),
    });
  }
  if (edge === "tilt_max") {
    return sanitizeStageBounds({
      ...b,
      tilt_min: Math.min(b.tilt_min, t),
      tilt_max: t,
    });
  }
  if (mirrored) {
    const mp = clamp01(1 - p);
    if (edge === "pan_min") {
      return sanitizeStageBounds({
        ...b,
        pan_invert: true,
        pan_min: Math.min(b.pan_min, mp),
        pan_max: mp,
      });
    }
    return sanitizeStageBounds({
      ...b,
      pan_invert: true,
      pan_min: mp,
      pan_max: Math.max(b.pan_max, mp),
    });
  }
  if (edge === "pan_min") {
    return sanitizeStageBounds({
      ...b,
      pan_min: p,
      pan_max: Math.max(b.pan_max, p),
    });
  }
  return sanitizeStageBounds({
    ...b,
    pan_min: Math.min(b.pan_min, p),
    pan_max: p,
  });
}

export function evaluateMotion2DPhase(
  shape: MotionShape2D,
  basePhaseCycles: number,
  uI: number,
  phaseDeg: number,
  phaseSpreadDeg: number,
  centerPan: number,
  centerTilt: number,
  panAmplitude: number,
  tiltAmplitude: number,
  lissajousRatioX = 1,
  lissajousRatioY = 2,
  lissajousPhaseDeg = 90,
): [number, number] {
  const rawPhi =
    basePhaseCycles + phaseDeg / 360 + uI * (phaseSpreadDeg / 360);
  const phi = ((rawPhi % 1) + 1) % 1;
  const angle = Math.PI * 2 * phi;
  let dx = 0;
  let dy = 0;
  if (shape === "circle") {
    dx = Math.cos(angle);
    dy = Math.sin(angle);
  } else if (shape === "figure8") {
    dx = Math.sin(angle);
    dy = Math.sin(2 * angle);
  } else {
    const rx = Math.max(1, Math.min(8, lissajousRatioX));
    const ry = Math.max(1, Math.min(8, lissajousRatioY));
    const delta = (lissajousPhaseDeg * Math.PI) / 180;
    dx = Math.sin(rx * angle + delta);
    dy = Math.sin(ry * angle);
  }
  const pAmp = Math.max(0, Math.min(0.5, panAmplitude));
  const tAmp = Math.max(0, Math.min(0.5, tiltAmplitude));
  return [
    clamp01(centerPan + pAmp * dx),
    clamp01(centerTilt + tAmp * dy),
  ];
}

export function sampleMotion2DPreviewPoints(
  shape: MotionShape2D,
  centerPan: number,
  centerTilt: number,
  panAmplitude: number,
  tiltAmplitude: number,
  steps = 48,
  lissajousRatioX = 1,
  lissajousRatioY = 2,
  lissajousPhaseDeg = 90,
): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const count = Math.max(8, Math.min(128, steps));
  for (let i = 0; i <= count; i++) {
    pts.push(
      evaluateMotion2DPhase(
        shape,
        i / count,
        0,
        0,
        0,
        centerPan,
        centerTilt,
        panAmplitude,
        tiltAmplitude,
        lissajousRatioX,
        lissajousRatioY,
        lissajousPhaseDeg,
      ),
    );
  }
  return pts;
}

export function validateRdmUid(uid: string): boolean {
  return /^[0-9a-fA-F]{4}[:-][0-9a-fA-F]{8}$/.test(uid.trim());
}

export function hasMovingHeadCapabilities(
  detail: FixtureDetail | undefined,
  modeName: string,
): { hasPanTilt: boolean; hasOptics: boolean; hasCmy: boolean } {
  if (!detail) {
    return { hasPanTilt: false, hasOptics: false, hasCmy: false };
  }
  const mode = detail.expanded_modes.find((m) => m.name === modeName);
  if (!mode) {
    return { hasPanTilt: false, hasOptics: false, hasCmy: false };
  }
  const hasPanTilt = mode.channels.some(
    (c) => c.role.kind === "pan" || c.role.kind === "tilt",
  );
  const hasOptics = mode.channels.some(
    (c) =>
      c.role.kind === "zoom" ||
      c.role.kind === "focus" ||
      c.role.kind === "iris" ||
      c.role.kind === "frost" ||
      c.role.kind === "gobo_wheel" ||
      c.role.kind === "gobo_rotation" ||
      c.role.kind === "prism" ||
      c.role.kind === "prism_rotation",
  );
  const hasC = mode.channels.some(
    (c) => c.role.kind === "color_intensity" && c.role.color === "Cyan",
  );
  const hasM = mode.channels.some(
    (c) => c.role.kind === "color_intensity" && c.role.color === "Magenta",
  );
  const hasY = mode.channels.some(
    (c) => c.role.kind === "color_intensity" && c.role.color === "Yellow",
  );
  const hasRgb = mode.channels.some(
    (c) =>
      c.role.kind === "color_intensity" &&
      (c.role.color === "Red" ||
        c.role.color === "Green" ||
        c.role.color === "Blue"),
  );
  return { hasPanTilt, hasOptics, hasCmy: hasC && hasM && hasY && !hasRgb };
}

export function createSimulatedRdmDevices(): RdmDeviceInfo[] {
  return [
    {
      uid: "4D50:00010001",
      node_ip: "192.168.1.50",
      net: 0,
      subnet: 0,
      uni: 0,
      dmx_start_address: 1,
      dmx_footprint: 17,
      current_personality: 1,
      personality_count: 2,
      personalities: [
        { index: 1, footprint: 17, description: "17ch Extended 16-bit" },
        { index: 2, footprint: 12, description: "12ch Standard 8-bit" },
      ],
      model_description: "Pro Spot 300 CMY (Sim)",
      manufacturer_label: "TaktLight Sim",
      device_label: "Front Left Spot",
      identify_active: false,
      last_seen_sec: 0,
    },
    {
      uid: "4D50:00010002",
      node_ip: "192.168.1.50",
      net: 0,
      subnet: 0,
      uni: 0,
      dmx_start_address: 18,
      dmx_footprint: 17,
      current_personality: 1,
      personality_count: 2,
      personalities: [
        { index: 1, footprint: 17, description: "17ch Extended 16-bit" },
        { index: 2, footprint: 12, description: "12ch Standard 8-bit" },
      ],
      model_description: "Pro Spot 300 CMY (Sim)",
      manufacturer_label: "TaktLight Sim",
      device_label: "Front Right Spot",
      identify_active: false,
      last_seen_sec: 0,
    },
  ];
}
