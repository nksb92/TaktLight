import {
  evaluateCurve1DPhase,
  type FxElementDef,
  type MergeOp,
  type ShutterState,
} from "./mixerLogic";
import { evaluatePositionForFixture } from "./movingHeadLogic";
import type { ShowStateDto } from "./patchLogic";

export interface SimFixtureTraitState {
  masterDimmer: number;
  masterTouched: boolean;
  anyCellTouched: boolean;
  anyCellDimmerTouched: boolean;
  shutter: ShutterState;
  pan: number;
  panTouched: boolean;
  tilt: number;
  tiltTouched: boolean;
  zoom: number;
  zoomTouched: boolean;
  focus: number;
  focusTouched: boolean;
  iris: number;
  irisTouched: boolean;
  goboSlot: number;
  goboSlotTouched: boolean;
  goboRotation: number;
  goboRotationTouched: boolean;
  prism: number;
  prismTouched: boolean;
  prismRotation: number;
  prismRotationTouched: boolean;
  frost: number;
  frostTouched: boolean;
  customChannels: Record<string, number>;
}

export interface SimCellTraitState {
  dimmer: number;
  dimmerTouched: boolean;
  color: [number, number, number];
  colorTouched: boolean;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export function makeBlankSimFixtureStates(count: number): SimFixtureTraitState[] {
  return Array.from({ length: count }, () => ({
    masterDimmer: 0,
    masterTouched: false,
    anyCellTouched: false,
    anyCellDimmerTouched: false,
    shutter: { kind: "open" } as ShutterState,
    pan: 0.5,
    panTouched: false,
    tilt: 0.5,
    tiltTouched: false,
    zoom: 0.5,
    zoomTouched: false,
    focus: 0.5,
    focusTouched: false,
    iris: 1,
    irisTouched: false,
    goboSlot: 0,
    goboSlotTouched: false,
    goboRotation: 0,
    goboRotationTouched: false,
    prism: 0,
    prismTouched: false,
    prismRotation: 0,
    prismRotationTouched: false,
    frost: 0,
    frostTouched: false,
    customChannels: {},
  }));
}

export function makeBlankSimCellStates(count: number): SimCellTraitState[] {
  return Array.from({ length: count }, () => ({
    dimmer: 0,
    dimmerTouched: false,
    color: [0, 0, 0] as [number, number, number],
    colorTouched: false,
  }));
}

export function applyStaticPositionOrBeamTrait(
  elem: Extract<FxElementDef, { kind: "static_trait" }>,
  show: ShowStateDto,
  orderedFixtures: Array<[number, number]>,
  fxStates: SimFixtureTraitState[],
  alpha: number,
  applyScalarMerge: (op: MergeOp, cur: number, val: number, a: number) => number,
): boolean {
  const sampleRange = (defStart: number, u: number): number => {
    const v0 = elem.value_start ?? defStart;
    const v1 = elem.value_end ?? v0;
    return v0 + u * (v1 - v0);
  };
  if (elem.trait === "position") {
    const pal = elem.palette_ref
      ? (show.position_palettes ?? []).find((p) => p.id === elem.palette_ref)
      : undefined;
    const fallbackPan = clamp01(elem.value_start ?? 0.5);
    const fallbackTilt = clamp01(elem.value_end ?? 0.5);
    for (const [fxIdx, u] of orderedFixtures) {
      const [pan, tilt] = pal
        ? evaluatePositionForFixture(pal, show.patch[fxIdx]?.id, u)
        : [fallbackPan, fallbackTilt];
      fxStates[fxIdx].pan = applyScalarMerge(elem.op, fxStates[fxIdx].pan, pan, alpha);
      fxStates[fxIdx].panTouched = true;
      fxStates[fxIdx].tilt = applyScalarMerge(elem.op, fxStates[fxIdx].tilt, tilt, alpha);
      fxStates[fxIdx].tiltTouched = true;
    }
    return true;
  }
  if (elem.trait === "pan") {
    for (const [fxIdx, u] of orderedFixtures) {
      const pan = clamp01(sampleRange(0.5, u));
      fxStates[fxIdx].pan = applyScalarMerge(elem.op, fxStates[fxIdx].pan, pan, alpha);
      fxStates[fxIdx].panTouched = true;
    }
    return true;
  }
  if (elem.trait === "tilt") {
    for (const [fxIdx, u] of orderedFixtures) {
      const tilt = clamp01(sampleRange(0.5, u));
      fxStates[fxIdx].tilt = applyScalarMerge(elem.op, fxStates[fxIdx].tilt, tilt, alpha);
      fxStates[fxIdx].tiltTouched = true;
    }
    return true;
  }
  if (elem.trait === "beam") {
    const bp = elem.palette_ref
      ? (show.beam_palettes ?? []).find((p) => p.id === elem.palette_ref)
      : undefined;
    if (bp) {
      for (const [fxIdx] of orderedFixtures) {
        if (bp.zoom != null) {
          fxStates[fxIdx].zoom = applyScalarMerge(elem.op, fxStates[fxIdx].zoom, clamp01(bp.zoom), alpha);
          fxStates[fxIdx].zoomTouched = true;
        }
        if (bp.focus != null) {
          fxStates[fxIdx].focus = applyScalarMerge(elem.op, fxStates[fxIdx].focus, clamp01(bp.focus), alpha);
          fxStates[fxIdx].focusTouched = true;
        }
        if (bp.iris != null) {
          fxStates[fxIdx].iris = applyScalarMerge(elem.op, fxStates[fxIdx].iris, clamp01(bp.iris), alpha);
          fxStates[fxIdx].irisTouched = true;
        }
        if (bp.gobo_slot != null && alpha > 0.01) {
          fxStates[fxIdx].goboSlot = bp.gobo_slot;
          fxStates[fxIdx].goboSlotTouched = true;
        }
        if (bp.gobo_rotation != null) {
          fxStates[fxIdx].goboRotation = Math.max(-1, Math.min(1, bp.gobo_rotation));
          fxStates[fxIdx].goboRotationTouched = true;
        }
        if (bp.prism != null) {
          fxStates[fxIdx].prism = applyScalarMerge(elem.op, fxStates[fxIdx].prism, clamp01(bp.prism), alpha);
          fxStates[fxIdx].prismTouched = true;
        }
        if (bp.prism_rotation != null) {
          fxStates[fxIdx].prismRotation = Math.max(-1, Math.min(1, bp.prism_rotation));
          fxStates[fxIdx].prismRotationTouched = true;
        }
        if (bp.frost != null) {
          fxStates[fxIdx].frost = applyScalarMerge(elem.op, fxStates[fxIdx].frost, clamp01(bp.frost), alpha);
          fxStates[fxIdx].frostTouched = true;
        }
      }
    }
    return true;
  }
  if (elem.trait === "zoom") {
    for (const [fxIdx, u] of orderedFixtures) {
      const val = clamp01(sampleRange(0.5, u));
      fxStates[fxIdx].zoom = applyScalarMerge(elem.op, fxStates[fxIdx].zoom, val, alpha);
      fxStates[fxIdx].zoomTouched = true;
    }
    return true;
  }
  if (elem.trait === "focus") {
    for (const [fxIdx, u] of orderedFixtures) {
      const val = clamp01(sampleRange(0.5, u));
      fxStates[fxIdx].focus = applyScalarMerge(elem.op, fxStates[fxIdx].focus, val, alpha);
      fxStates[fxIdx].focusTouched = true;
    }
    return true;
  }
  if (elem.trait === "iris") {
    for (const [fxIdx, u] of orderedFixtures) {
      const val = clamp01(sampleRange(1, u));
      fxStates[fxIdx].iris = applyScalarMerge(elem.op, fxStates[fxIdx].iris, val, alpha);
      fxStates[fxIdx].irisTouched = true;
    }
    return true;
  }
  if (elem.trait === "gobo" || elem.trait === "gobo_slot") {
    if (alpha > 0.01) {
      for (const [fxIdx, u] of orderedFixtures) {
        const slot = Math.max(0, Math.round(sampleRange(0, u)));
        fxStates[fxIdx].goboSlot = slot;
        fxStates[fxIdx].goboSlotTouched = true;
      }
    }
    return true;
  }
  if (elem.trait === "gobo_rotation") {
    for (const [fxIdx, u] of orderedFixtures) {
      const val = Math.max(-1, Math.min(1, sampleRange(0, u)));
      fxStates[fxIdx].goboRotation = val;
      fxStates[fxIdx].goboRotationTouched = true;
    }
    return true;
  }
  if (elem.trait === "prism") {
    for (const [fxIdx, u] of orderedFixtures) {
      const val = clamp01(sampleRange(0, u));
      fxStates[fxIdx].prism = applyScalarMerge(elem.op, fxStates[fxIdx].prism, val, alpha);
      fxStates[fxIdx].prismTouched = true;
    }
    return true;
  }
  if (elem.trait === "prism_rotation") {
    for (const [fxIdx, u] of orderedFixtures) {
      const val = Math.max(-1, Math.min(1, sampleRange(0, u)));
      fxStates[fxIdx].prismRotation = val;
      fxStates[fxIdx].prismRotationTouched = true;
    }
    return true;
  }
  if (elem.trait === "frost") {
    for (const [fxIdx, u] of orderedFixtures) {
      const val = clamp01(sampleRange(0, u));
      fxStates[fxIdx].frost = applyScalarMerge(elem.op, fxStates[fxIdx].frost, val, alpha);
      fxStates[fxIdx].frostTouched = true;
    }
    return true;
  }
  if (elem.trait.startsWith("channel:")) {
    const chName = elem.trait.slice("channel:".length);
    for (const [fxIdx, u] of orderedFixtures) {
      const val = clamp01(sampleRange(0, u));
      fxStates[fxIdx].customChannels[chName] = applyScalarMerge(
        elem.op,
        fxStates[fxIdx].customChannels[chName] ?? 0,
        val,
        alpha,
      );
    }
    return true;
  }
  return false;
}

const FIXTURE_CURVE_1D_TRAITS = new Set([
  "master_dimmer",
  "pan",
  "tilt",
  "zoom",
  "focus",
  "iris",
  "frost",
  "prism",
  "gobo_rotation",
  "prism_rotation",
]);

export function applyFixtureCurve1DTrait(
  elem: Extract<FxElementDef, { kind: "curve_1d" }>,
  basePhase: number,
  phaseDeg: number,
  orderedFixtures: Array<[number, number]>,
  fxStates: SimFixtureTraitState[],
  alpha: number,
  applyScalarMerge: (op: MergeOp, cur: number, val: number, a: number) => number,
): boolean {
  if (!FIXTURE_CURVE_1D_TRAITS.has(elem.trait)) return false;
  const isBipolar =
    elem.op === "add" ||
    elem.trait === "gobo_rotation" ||
    elem.trait === "prism_rotation";
  for (const [fxIdx, u] of orderedFixtures) {
    const val = evaluateCurve1DPhase({
      waveform: elem.waveform,
      basePhaseCycles: basePhase,
      u,
      phaseDeg,
      phaseSpreadDeg: elem.phase_spread_deg,
      duty: elem.duty,
      amplitude: elem.amplitude,
      offset: elem.offset,
      isBipolarAddDimmer: isBipolar,
    });
    const st = fxStates[fxIdx];
    if (elem.trait === "master_dimmer") {
      st.masterDimmer = applyScalarMerge(elem.op, st.masterDimmer, val, alpha);
      st.masterTouched = true;
    } else if (elem.trait === "pan") {
      st.pan = applyScalarMerge(elem.op, st.pan, val, alpha);
      st.panTouched = true;
    } else if (elem.trait === "tilt") {
      st.tilt = applyScalarMerge(elem.op, st.tilt, val, alpha);
      st.tiltTouched = true;
    } else if (elem.trait === "zoom") {
      st.zoom = applyScalarMerge(elem.op, st.zoom, val, alpha);
      st.zoomTouched = true;
    } else if (elem.trait === "focus") {
      st.focus = applyScalarMerge(elem.op, st.focus, val, alpha);
      st.focusTouched = true;
    } else if (elem.trait === "iris") {
      st.iris = applyScalarMerge(elem.op, st.iris, val, alpha);
      st.irisTouched = true;
    } else if (elem.trait === "frost") {
      st.frost = applyScalarMerge(elem.op, st.frost, val, alpha);
      st.frostTouched = true;
    } else if (elem.trait === "prism") {
      st.prism = applyScalarMerge(elem.op, st.prism, val, alpha);
      st.prismTouched = true;
    } else if (elem.trait === "gobo_rotation") {
      st.goboRotation = Math.max(-1, Math.min(1, val));
      st.goboRotationTouched = true;
    } else if (elem.trait === "prism_rotation") {
      st.prismRotation = Math.max(-1, Math.min(1, val));
      st.prismRotationTouched = true;
    }
  }
  return true;
}

export function blendCrossfadeBuffersIntoStates(
  prevFx: SimFixtureTraitState[],
  prevCells: SimCellTraitState[],
  curFx: SimFixtureTraitState[],
  curCells: SimCellTraitState[],
  fxStates: SimFixtureTraitState[],
  cellStates: SimCellTraitState[],
  cellToFixture: number[],
  curWeight: number,
  alpha: number,
  applyScalarMerge: (op: MergeOp, cur: number, val: number, a: number) => number,
): void {
  const cw = clamp01(curWeight);
  const pw = 1 - cw;
  for (let i = 0; i < fxStates.length; i++) {
    const p = prevFx[i];
    const c = curFx[i];
    const dst = fxStates[i];
    if (p.masterTouched || c.masterTouched) {
      const pv = p.masterTouched ? p.masterDimmer : 0;
      const cv = c.masterTouched ? c.masterDimmer : 0;
      dst.masterDimmer = applyScalarMerge("htp", dst.masterDimmer, pv * pw + cv * cw, alpha);
      dst.masterTouched = true;
    }
    if (p.panTouched || c.panTouched) {
      const pv = p.panTouched ? p.pan : c.pan;
      const cv = c.panTouched ? c.pan : p.pan;
      dst.pan = applyScalarMerge("ltp", dst.pan, pv * pw + cv * cw, alpha);
      dst.panTouched = true;
    }
    if (p.tiltTouched || c.tiltTouched) {
      const pv = p.tiltTouched ? p.tilt : c.tilt;
      const cv = c.tiltTouched ? c.tilt : p.tilt;
      dst.tilt = applyScalarMerge("ltp", dst.tilt, pv * pw + cv * cw, alpha);
      dst.tiltTouched = true;
    }
    if (p.zoomTouched || c.zoomTouched) {
      const pv = p.zoomTouched ? p.zoom : c.zoom;
      const cv = c.zoomTouched ? c.zoom : p.zoom;
      dst.zoom = applyScalarMerge("ltp", dst.zoom, pv * pw + cv * cw, alpha);
      dst.zoomTouched = true;
    }
    if (p.focusTouched || c.focusTouched) {
      const pv = p.focusTouched ? p.focus : c.focus;
      const cv = c.focusTouched ? c.focus : p.focus;
      dst.focus = applyScalarMerge("ltp", dst.focus, pv * pw + cv * cw, alpha);
      dst.focusTouched = true;
    }
    if (p.irisTouched || c.irisTouched) {
      const pv = p.irisTouched ? p.iris : c.iris;
      const cv = c.irisTouched ? c.iris : p.iris;
      dst.iris = applyScalarMerge("ltp", dst.iris, pv * pw + cv * cw, alpha);
      dst.irisTouched = true;
    }
    if (p.goboRotationTouched || c.goboRotationTouched) {
      const pv = p.goboRotationTouched ? p.goboRotation : c.goboRotation;
      const cv = c.goboRotationTouched ? c.goboRotation : p.goboRotation;
      dst.goboRotation = pv * pw + cv * cw;
      dst.goboRotationTouched = true;
    }
    if (p.prismTouched || c.prismTouched) {
      const pv = p.prismTouched ? p.prism : c.prism;
      const cv = c.prismTouched ? c.prism : p.prism;
      dst.prism = applyScalarMerge("ltp", dst.prism, pv * pw + cv * cw, alpha);
      dst.prismTouched = true;
    }
    if (p.prismRotationTouched || c.prismRotationTouched) {
      const pv = p.prismRotationTouched ? p.prismRotation : c.prismRotation;
      const cv = c.prismRotationTouched ? c.prismRotation : p.prismRotation;
      dst.prismRotation = pv * pw + cv * cw;
      dst.prismRotationTouched = true;
    }
    if (p.frostTouched || c.frostTouched) {
      const pv = p.frostTouched ? p.frost : c.frost;
      const cv = c.frostTouched ? c.frost : p.frost;
      dst.frost = applyScalarMerge("ltp", dst.frost, pv * pw + cv * cw, alpha);
      dst.frostTouched = true;
    }
    if ((p.shutter.kind !== "open" || c.shutter.kind !== "open") && alpha > 0.01) {
      dst.shutter = cw >= 0.5 ? c.shutter : p.shutter;
    }
    if ((p.goboSlotTouched || c.goboSlotTouched) && alpha > 0.01) {
      dst.goboSlot =
        cw >= 0.5
          ? c.goboSlotTouched
            ? c.goboSlot
            : p.goboSlot
          : p.goboSlotTouched
            ? p.goboSlot
            : c.goboSlot;
      dst.goboSlotTouched = true;
    }
    if (p.anyCellTouched || c.anyCellTouched) dst.anyCellTouched = true;
    if (p.anyCellDimmerTouched || c.anyCellDimmerTouched) dst.anyCellDimmerTouched = true;
  }
  for (let i = 0; i < cellStates.length; i++) {
    const p = prevCells[i];
    const c = curCells[i];
    const dst = cellStates[i];
    if (p.dimmerTouched || c.dimmerTouched) {
      const pv = p.dimmerTouched ? p.dimmer : 0;
      const cv = c.dimmerTouched ? c.dimmer : 0;
      dst.dimmer = applyScalarMerge("htp", dst.dimmer, pv * pw + cv * cw, alpha);
      dst.dimmerTouched = true;
      fxStates[cellToFixture[i]].anyCellTouched = true;
      fxStates[cellToFixture[i]].anyCellDimmerTouched = true;
    }
    if (p.colorTouched || c.colorTouched) {
      const pc = p.colorTouched ? p.color : ([0, 0, 0] as [number, number, number]);
      const cc = c.colorTouched ? c.color : ([0, 0, 0] as [number, number, number]);
      dst.color = [
        applyScalarMerge("ltp", dst.color[0], pc[0] * pw + cc[0] * cw, alpha),
        applyScalarMerge("ltp", dst.color[1], pc[1] * pw + cc[1] * cw, alpha),
        applyScalarMerge("ltp", dst.color[2], pc[2] * pw + cc[2] * cw, alpha),
      ];
      dst.colorTouched = true;
      fxStates[cellToFixture[i]].anyCellTouched = true;
    }
  }
}

export function mergeSimLtpScratch(
  srcFx: SimFixtureTraitState[],
  srcCells: SimCellTraitState[],
  dstFx: SimFixtureTraitState[],
  dstCells: SimCellTraitState[],
  w: number,
): void {
  const cw = clamp01(w);
  if (cw <= 1e-6) return;
  for (let i = 0; i < srcFx.length; i++) {
    const s = srcFx[i];
    const d = dstFx[i];
    if (s.masterTouched) {
      d.masterDimmer = d.masterTouched
        ? d.masterDimmer + (s.masterDimmer - d.masterDimmer) * cw
        : s.masterDimmer * cw;
      d.masterTouched = true;
    }
    if (s.panTouched) {
      d.pan = d.panTouched ? d.pan + (s.pan - d.pan) * cw : s.pan;
      d.panTouched = true;
    }
    if (s.tiltTouched) {
      d.tilt = d.tiltTouched ? d.tilt + (s.tilt - d.tilt) * cw : s.tilt;
      d.tiltTouched = true;
    }
    if (s.zoomTouched) {
      d.zoom = d.zoomTouched ? d.zoom + (s.zoom - d.zoom) * cw : s.zoom;
      d.zoomTouched = true;
    }
    if (s.focusTouched) {
      d.focus = d.focusTouched ? d.focus + (s.focus - d.focus) * cw : s.focus;
      d.focusTouched = true;
    }
    if (s.irisTouched) {
      d.iris = d.irisTouched ? d.iris + (s.iris - d.iris) * cw : s.iris;
      d.irisTouched = true;
    }
    if (s.goboSlotTouched && cw > 0.01) {
      d.goboSlot = s.goboSlot;
      d.goboSlotTouched = true;
    }
    if (s.goboRotationTouched) {
      d.goboRotation = d.goboRotationTouched
        ? d.goboRotation + (s.goboRotation - d.goboRotation) * cw
        : s.goboRotation;
      d.goboRotationTouched = true;
    }
    if (s.prismTouched) {
      d.prism = d.prismTouched ? d.prism + (s.prism - d.prism) * cw : s.prism;
      d.prismTouched = true;
    }
    if (s.prismRotationTouched) {
      d.prismRotation = d.prismRotationTouched
        ? d.prismRotation + (s.prismRotation - d.prismRotation) * cw
        : s.prismRotation;
      d.prismRotationTouched = true;
    }
    if (s.frostTouched) {
      d.frost = d.frostTouched ? d.frost + (s.frost - d.frost) * cw : s.frost;
      d.frostTouched = true;
    }
    if (s.shutter.kind !== "open" && cw > 0.01) {
      d.shutter = s.shutter;
    }
    if (s.anyCellTouched) d.anyCellTouched = true;
    if (s.anyCellDimmerTouched) d.anyCellDimmerTouched = true;
  }
  for (let i = 0; i < srcCells.length; i++) {
    const s = srcCells[i];
    const d = dstCells[i];
    if (s.dimmerTouched) {
      d.dimmer = d.dimmerTouched ? d.dimmer + (s.dimmer - d.dimmer) * cw : s.dimmer * cw;
      d.dimmerTouched = true;
    }
    if (s.colorTouched) {
      if (d.colorTouched) {
        d.color = [
          d.color[0] + (s.color[0] - d.color[0]) * cw,
          d.color[1] + (s.color[1] - d.color[1]) * cw,
          d.color[2] + (s.color[2] - d.color[2]) * cw,
        ];
      } else {
        d.color = [...s.color];
        d.colorTouched = true;
      }
    }
  }
}
