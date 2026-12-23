import {
  ALL_SECTION_KINDS,
  SECTION_COLORS,
  SECTION_LABELS,
} from "./automationLogic";
import {
  type EnergyProfileDef,
  type EnergyTier,
  resolveTierSceneIds,
} from "./liveControlLogic";
import {
  type AudioAnalysisResult,
  type AutoTimelineReport,
  type AutoTimelineSettingsDef,
  type AutoZoneDef,
  type ClipDef,
  DEFAULT_AUTO_TIMELINE_SETTINGS,
  type SectionKind,
  type SectionVocabulary,
  type TempoPointDef,
  type TimelineDef,
  type TimelineMarkerDef,
  type TrackDef,
  type TrackEnergyAnalysis,
} from "./mixerLogic";
import type { ShowStateDto } from "./patchLogic";

export { ALL_SECTION_KINDS, SECTION_COLORS, SECTION_LABELS };

export const ENERGY_FRAME_HOP_SEC = 0.1;

export const TIER_COLORS: Record<EnergyTier, string> = {
  silence: "#4A5A6A",
  low: "#2255AA",
  medium: "#8833AA",
  high: "#FF5500",
};

export function classifyEnergyTier(
  normalized: number,
  rmsDbfs: number,
  profile: Pick<
    EnergyProfileDef,
    "silence_threshold" | "low_to_med_threshold" | "med_to_high_threshold"
  >,
): EnergyTier {
  if (rmsDbfs < -50 || normalized < profile.silence_threshold) return "silence";
  if (normalized < profile.low_to_med_threshold) return "low";
  if (normalized < profile.med_to_high_threshold) return "medium";
  return "high";
}

export interface BarGrid {
  barStartsSec: number[];
  beatsPerBar: number;
}

function sortedTempoPoints(tempoMap: TempoPointDef[]): Array<[number, number]> {
  return [...tempoMap]
    .map((p): [number, number] => [p.at_sec, Math.max(20, Math.min(300, p.bpm))])
    .sort((a, b) => a[0] - b[0]);
}

function bpmAtTime(points: Array<[number, number]>, fallback: number, t: number): number {
  let active = fallback;
  for (const [atSec, bpm] of points) {
    if (atSec <= t) active = bpm;
    else break;
  }
  return active;
}

function integrateSignedBeats(
  points: Array<[number, number]>,
  fallback: number,
  t0: number,
  t1: number,
): number {
  if (Math.abs(t1 - t0) <= 1e-12) return 0;
  if (t1 < t0) return -integrateSignedBeats(points, fallback, t1, t0);
  if (points.length === 0) return ((t1 - t0) * fallback) / 60;
  let cur = t0;
  let beats = 0;
  for (const [atSec] of points) {
    if (atSec > cur && atSec < t1) {
      beats += ((atSec - cur) * bpmAtTime(points, fallback, cur)) / 60;
      cur = atSec;
    }
  }
  if (t1 > cur) {
    beats += ((t1 - cur) * bpmAtTime(points, fallback, cur)) / 60;
  }
  return beats;
}

export function beatAtTime(
  tempoMap: TempoPointDef[],
  showBpm: number,
  gridOffsetSec: number,
  tSec: number,
): number {
  const fallback = Math.max(20, Math.min(300, showBpm || 120));
  return integrateSignedBeats(sortedTempoPoints(tempoMap), fallback, gridOffsetSec, tSec);
}

export function timeAtBeat(
  tempoMap: TempoPointDef[],
  showBpm: number,
  gridOffsetSec: number,
  beats: number,
): number {
  const fallback = Math.max(20, Math.min(300, showBpm || 120));
  const points = sortedTempoPoints(tempoMap);
  if (points.length === 0) return gridOffsetSec + (beats * 60) / fallback;
  if (Math.abs(beats) <= 1e-12) return gridOffsetSec;

  if (beats > 0) {
    let curT = gridOffsetSec;
    let rem = beats;
    for (const [atSec] of points) {
      if (atSec <= curT) continue;
      const bpm = bpmAtTime(points, fallback, curT);
      const segBeats = ((atSec - curT) * bpm) / 60;
      if (rem <= segBeats + 1e-9) return curT + (rem * 60) / bpm;
      rem -= segBeats;
      curT = atSec;
    }
    const bpm = bpmAtTime(points, fallback, curT);
    return curT + (rem * 60) / bpm;
  } else {
    let curT = gridOffsetSec;
    let rem = -beats;
    for (let i = points.length - 1; i >= 0; i--) {
      const [atSec] = points[i];
      if (atSec >= curT) continue;
      const bpm = bpmAtTime(points, fallback, atSec);
      const segBeats = ((curT - atSec) * bpm) / 60;
      if (rem <= segBeats + 1e-9) return curT - (rem * 60) / bpm;
      rem -= segBeats;
      curT = atSec;
    }
    const firstBpm = points[0][0] >= curT ? fallback : points[0][1];
    return curT - (rem * 60) / firstBpm;
  }
}

export function buildBarGrid(
  tl: TimelineDef,
  showBpm: number,
  beatsPerBar = 4,
): BarGrid {
  const bpb = Math.max(2, Math.min(8, Math.round(beatsPerBar)));
  const dur = Math.max(0, tl.duration_sec);
  const offset = tl.grid_offset_sec ?? 0;
  const minBeat = beatAtTime(tl.tempo_map, showBpm, offset, 0);
  const maxBeat = beatAtTime(tl.tempo_map, showBpm, offset, dur);
  const firstBar = Math.floor(minBeat / bpb);
  const lastBar = Math.ceil(maxBeat / bpb);
  const barStartsSec: number[] = [];
  for (let b = firstBar; b <= lastBar; b++) {
    barStartsSec.push(timeAtBeat(tl.tempo_map, showBpm, offset, b * bpb));
  }
  if (barStartsSec.length === 0) barStartsSec.push(offset);
  return { barStartsSec, beatsPerBar: bpb };
}

export function buildBeatGrid(tl: TimelineDef, showBpm: number): BarGrid {
  const dur = Math.max(0, tl.duration_sec);
  const offset = tl.grid_offset_sec ?? 0;
  const minBeat = Math.floor(beatAtTime(tl.tempo_map, showBpm, offset, 0));
  const maxBeat = Math.ceil(beatAtTime(tl.tempo_map, showBpm, offset, dur));
  const barStartsSec: number[] = [];
  for (let b = minBeat; b <= maxBeat; b++) {
    barStartsSec.push(timeAtBeat(tl.tempo_map, showBpm, offset, b));
  }
  if (barStartsSec.length === 0) barStartsSec.push(offset);
  return { barStartsSec, beatsPerBar: 1 };
}

export function snapToNearestBar(grid: BarGrid, tSec: number): number {
  const bars = grid.barStartsSec;
  if (bars.length === 0) return tSec;
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid] < tSec) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return bars[0];
  if (lo >= bars.length) return bars[bars.length - 1];
  const prev = bars[lo - 1];
  const next = bars[lo];
  return Math.abs(tSec - prev) <= Math.abs(next - tSec) ? prev : next;
}

function nextZoneId(zones: AutoZoneDef[]): string {
  let maxNum = zones.length;
  for (const z of zones) {
    const m = /^z_(\d+)$/.exec(z.id);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return `z_${maxNum + 1}`;
}

export function splitZone(
  zones: AutoZoneDef[],
  zoneId: string,
  atSec: number,
  grid: BarGrid,
): AutoZoneDef[] {
  const idx = zones.findIndex((z) => z.id === zoneId);
  if (idx < 0) return zones;
  const z = zones[idx];
  const snapped = snapToNearestBar(grid, atSec);
  if (snapped <= z.start_sec + 1e-4 || snapped >= z.end_sec - 1e-4) return zones;
  const out = zones.map((item) => ({ ...item }));
  out[idx] = { ...z, end_sec: snapped, user_edited: true };
  out.splice(idx + 1, 0, {
    ...z,
    id: nextZoneId(zones),
    start_sec: snapped,
    user_edited: true,
  });
  return out;
}

export function mergeWithNextZone(zones: AutoZoneDef[], zoneId: string): AutoZoneDef[] {
  const idx = zones.findIndex((z) => z.id === zoneId);
  if (idx < 0 || idx + 1 >= zones.length) return zones;
  const out = zones.map((item) => ({ ...item }));
  const next = out.splice(idx + 1, 1)[0];
  out[idx] = { ...out[idx], end_sec: next.end_sec, user_edited: true };
  return out;
}

export function deleteZone(zones: AutoZoneDef[], zoneId: string): AutoZoneDef[] {
  const idx = zones.findIndex((z) => z.id === zoneId);
  if (idx < 0) return zones;
  const out = zones.map((item) => ({ ...item }));
  out.splice(idx, 1);
  return out;
}

export function resizeZoneEdge(
  zones: AutoZoneDef[],
  zoneId: string,
  edge: "start" | "end",
  newSec: number,
  grid: BarGrid,
  maxDurationSec: number,
): AutoZoneDef[] {
  const idx = zones.findIndex((z) => z.id === zoneId);
  if (idx < 0) return zones;
  const z = zones[idx];

  if (
    edge === "end" &&
    idx + 1 < zones.length &&
    Math.abs(zones[idx + 1].start_sec - z.end_sec) <= 1e-3
  ) {
    return moveZoneBoundary(zones, zoneId, newSec, grid);
  }
  if (
    edge === "start" &&
    idx > 0 &&
    Math.abs(z.start_sec - zones[idx - 1].end_sec) <= 1e-3
  ) {
    return moveZoneBoundary(zones, zones[idx - 1].id, newSec, grid);
  }

  let minDur = 0.5;
  for (let i = 0; i + 1 < grid.barStartsSec.length; i++) {
    if (grid.barStartsSec[i] <= newSec && grid.barStartsSec[i + 1] >= newSec) {
      minDur = Math.max(0.1, grid.barStartsSec[i + 1] - grid.barStartsSec[i]);
      break;
    }
  }
  if (grid.barStartsSec.length >= 2 && minDur === 0.5) {
    minDur = Math.max(0.1, grid.barStartsSec[1] - grid.barStartsSec[0]);
  }

  const snapped = snapToNearestBar(grid, newSec);
  const out = zones.map((item) => ({ ...item }));
  if (edge === "start") {
    const floor = idx > 0 ? zones[idx - 1].end_sec : 0;
    const ceil = z.end_sec - minDur;
    if (floor > ceil + 1e-4) return zones;
    const clamped = Math.max(floor, Math.min(ceil, snapped));
    if (clamped >= z.end_sec - 1e-4) return zones;
    out[idx] = { ...out[idx], start_sec: clamped, user_edited: true };
    return out;
  } else {
    const floor = z.start_sec + minDur;
    const ceil =
      idx + 1 < zones.length
        ? zones[idx + 1].start_sec
        : Math.max(maxDurationSec, z.end_sec);
    if (floor > ceil + 1e-4) return zones;
    const clamped = Math.max(floor, Math.min(ceil, snapped));
    if (clamped <= z.start_sec + 1e-4) return zones;
    out[idx] = { ...out[idx], end_sec: clamped, user_edited: true };
    return out;
  }
}

export function computeFourBeatBarAtTime(
  tl: TimelineDef,
  showBpm: number,
  atSec: number,
  maxDurationSec: number,
): { startSec: number; endSec: number } | null {
  if (!Number.isFinite(atSec) || atSec < 0) return null;
  const effDur = Math.max(tl.duration_sec, maxDurationSec, atSec + 4);
  const grid = buildBarGrid({ ...tl, duration_sec: effDur }, showBpm, 4);
  const bars = grid.barStartsSec;
  for (let i = 0; i + 1 < bars.length; i++) {
    const b0 = bars[i];
    const b1 = bars[i + 1];
    if (atSec >= b0 - 1e-6 && atSec < b1 - 1e-6) {
      const startSec = Math.max(0, b0);
      const endSec = Math.min(effDur, b1);
      if (endSec - startSec >= 0.1) {
        return { startSec, endSec };
      }
    }
  }
  return null;
}

export function canPunchFourBeatZone(
  zones: AutoZoneDef[],
  barStart: number,
  barEnd: number,
  atSec: number,
): { startSec: number; endSec: number; parentZone: AutoZoneDef | null } | null {
  const barDur = barEnd - barStart;
  if (barDur < 0.1) return null;
  const overlapping = zones.filter(
    (z) => z.end_sec > barStart + 1e-4 && z.start_sec < barEnd - 1e-4,
  );
  if (overlapping.length === 0) {
    return { startSec: barStart, endSec: barEnd, parentZone: null };
  }
  // Suppress if any overlapping zone is already <= 4 beats long
  if (overlapping.some((z) => z.end_sec - z.start_sec <= barDur + 0.05)) {
    return null;
  }
  const hovered = overlapping.find(
    (z) => atSec >= z.start_sec - 1e-4 && atSec <= z.end_sec + 1e-4,
  );
  if (hovered) {
    const s0 = Math.max(barStart, hovered.start_sec);
    const s1 = Math.min(barEnd, hovered.end_sec);
    if (s1 - s0 < 0.1) return null;
    return { startSec: s0, endSec: s1, parentZone: hovered };
  }
  // Hovering in empty gap within this 4-beat bar
  let prevEnd = 0;
  let nextStart = Number.POSITIVE_INFINITY;
  for (const z of zones) {
    if (z.end_sec <= atSec + 1e-4 && z.end_sec > prevEnd) prevEnd = z.end_sec;
    if (z.start_sec >= atSec - 1e-4 && z.start_sec < nextStart) nextStart = z.start_sec;
  }
  const s0 = Math.max(barStart, prevEnd);
  const s1 = Math.min(barEnd, nextStart);
  if (s1 - s0 < 0.1) return null;
  return { startSec: s0, endSec: s1, parentZone: null };
}

export function insertOrPunchZone(args: {
  zones: AutoZoneDef[];
  startSec: number;
  endSec: number;
  section?: SectionKind;
  detectedTier?: EnergyTier;
}): { zones: AutoZoneDef[]; createdZoneId: string } | null {
  const s0 = Math.max(0, args.startSec);
  const s1 = args.endSec;
  if (s1 <= s0 + 0.05) return null;

  const createdZoneId = nextZoneId(args.zones);
  const m = /^z_(\d+)$/.exec(createdZoneId);
  let maxNum = m ? Number(m[1]) : args.zones.length + 1;
  const out: AutoZoneDef[] = [];

  for (const z of args.zones) {
    if (z.end_sec <= s0 + 1e-4 || z.start_sec >= s1 - 1e-4) {
      out.push({ ...z });
    } else if (z.start_sec < s0 - 1e-4 && z.end_sec > s1 + 1e-4) {
      out.push({ ...z, end_sec: s0, user_edited: true });
      maxNum += 1;
      out.push({ ...z, id: `z_${maxNum}`, start_sec: s1, user_edited: true });
    } else if (z.start_sec < s0 - 1e-4 && z.end_sec > s0 + 1e-4) {
      out.push({ ...z, end_sec: s0, user_edited: true });
    } else if (z.start_sec < s1 - 1e-4 && z.end_sec > s1 + 1e-4) {
      out.push({ ...z, start_sec: s1, user_edited: true });
    }
  }

  out.push({
    id: createdZoneId,
    start_sec: s0,
    end_sec: s1,
    section: args.section ?? "intro",
    detected_tier: args.detectedTier ?? "medium",
    tier_override: null,
    user_edited: true,
  });
  out.sort((a, b) => a.start_sec - b.start_sec);
  return { zones: out, createdZoneId };
}

export function syncAutoMarkersWithZones(
  markers: TimelineMarkerDef[] | undefined,
  zones: AutoZoneDef[],
  autoSettings?: AutoTimelineSettingsDef | null,
): TimelineMarkerDef[] {
  const current = markers ?? [];
  const hasAutoMarkers = current.some((m) => m.id.startsWith("auto_mk_"));
  const shouldSync =
    hasAutoMarkers || (autoSettings != null && autoSettings.generate_markers !== false);
  if (!shouldSync) return current;

  const manualMarkers = current.filter((m) => !m.id.startsWith("auto_mk_"));
  const autoMarkers: TimelineMarkerDef[] = zones.map((z) => ({
    id: `auto_mk_${z.id}`,
    time_sec: z.start_sec,
    label: SECTION_LABELS[z.section],
    color: SECTION_COLORS[z.section],
  }));
  return [...manualMarkers, ...autoMarkers].sort((a, b) => a.time_sec - b.time_sec);
}

export function moveZoneBoundary(
  zones: AutoZoneDef[],
  leftZoneId: string,
  newSec: number,
  grid: BarGrid,
): AutoZoneDef[] {
  const idx = zones.findIndex((z) => z.id === leftZoneId);
  if (idx < 0 || idx + 1 >= zones.length) return zones;
  const left = zones[idx];
  const right = zones[idx + 1];
  let barDur = 2.0;
  for (let i = 0; i + 1 < grid.barStartsSec.length; i++) {
    if (grid.barStartsSec[i] <= newSec && grid.barStartsSec[i + 1] >= newSec) {
      barDur = Math.max(0.1, grid.barStartsSec[i + 1] - grid.barStartsSec[i]);
      break;
    }
  }
  const minAllowed = left.start_sec + barDur - 1e-4;
  const maxAllowed = right.end_sec - barDur + 1e-4;
  if (minAllowed > maxAllowed) return zones;
  const clamped = Math.max(minAllowed, Math.min(maxAllowed, snapToNearestBar(grid, newSec)));
  const snapped = snapToNearestBar(grid, clamped);
  if (snapped <= left.start_sec + 1e-4 || snapped >= right.end_sec - 1e-4) return zones;
  const out = zones.map((item) => ({ ...item }));
  out[idx] = { ...out[idx], end_sec: snapped, user_edited: true };
  out[idx + 1] = { ...out[idx + 1], start_sec: snapped, user_edited: true };
  return out;
}

export function buildFallbackTrackEnergyAnalysis(
  audioAnalysis: AudioAnalysisResult | undefined,
  audioKey: string,
  fallbackDurationSec: number,
  fallbackBpm: number,
): TrackEnergyAnalysis {
  const durationSec = Math.max(0.1, audioAnalysis?.duration_sec ?? fallbackDurationSec);
  const numFrames = Math.max(1, Math.ceil(durationSec / ENERGY_FRAME_HOP_SEC));
  const peaks = audioAnalysis?.waveform_peaks ?? [];
  const raw = new Array<number>(numFrames).fill(0);
  const rmsDbfs = new Array<number>(numFrames).fill(-120);

  if (peaks.length > 0) {
    for (let f = 0; f < numFrames; f++) {
      const p0 = Math.floor((f / numFrames) * peaks.length);
      const p1 = Math.max(p0 + 1, Math.floor(((f + 1) / numFrames) * peaks.length));
      let sum = 0;
      let cnt = 0;
      for (let i = p0; i < Math.min(peaks.length, p1); i++) {
        const amp = Math.max(Math.abs(peaks[i].min), Math.abs(peaks[i].max));
        sum += amp;
        cnt++;
      }
      const avg = cnt > 0 ? sum / cnt : 0;
      raw[f] = avg;
      rmsDbfs[f] = 20 * Math.log10(Math.max(1e-6, avg * 0.7));
    }
  } else {
    // Smooth synthetic arc when no waveform peaks are in memory
    for (let f = 0; f < numFrames; f++) {
      const u = f / Math.max(1, numFrames - 1);
      const v = u < 0.2 ? 0.2 : u < 0.35 ? 0.55 : u < 0.75 ? 0.9 : 0.25;
      raw[f] = v;
      rmsDbfs[f] = 20 * Math.log10(Math.max(1e-6, v * 0.5));
    }
  }

  let minV = Number.POSITIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  for (let f = 0; f < numFrames; f++) {
    if (rmsDbfs[f] > -55) {
      if (raw[f] < minV) minV = raw[f];
      if (raw[f] > maxV) maxV = raw[f];
    }
  }
  const span = Math.max(0.05, Number.isFinite(maxV - minV) ? maxV - minV : 1);
  const energy = raw.map((v, i) =>
    rmsDbfs[i] <= -55 ? 0 : Math.max(0, Math.min(1, (v - minV) / span)),
  );

  return {
    cache_key: `sim:${audioKey}:${durationSec.toFixed(2)}`,
    sample_rate: audioAnalysis?.sample_rate ?? 44100,
    duration_sec: durationSec,
    frame_hop_sec: ENERGY_FRAME_HOP_SEC,
    energy,
    rms_dbfs: rmsDbfs,
    estimated_bpm: audioAnalysis?.estimated_bpm ?? fallbackBpm,
    grid_offset_sec: audioAnalysis?.grid_offset_sec ?? 0,
    downbeat_confidence: 0.75,
    phrase_offset_bars: 0,
    transients: audioAnalysis?.transients ?? [],
    waveform_peaks: peaks,
  };
}

export function detectAutoZonesFallback(
  analysis: TrackEnergyAnalysis,
  tl: TimelineDef,
  showBpm: number,
  audioClipStartSec: number,
  profile: EnergyProfileDef,
  beatsPerBar = 4,
  phraseBars = 8,
  vocabulary: SectionVocabulary = "electronic",
): AutoZoneDef[] {
  const rangeStart = Math.max(0, audioClipStartSec);
  const rangeEnd = Math.min(tl.duration_sec, audioClipStartSec + analysis.duration_sec);
  if (rangeEnd <= rangeStart + 1e-4 || analysis.energy.length === 0) return [];

  const grid = buildBarGrid(tl, showBpm, beatsPerBar);
  const hop = Math.max(1e-4, analysis.frame_hop_sec);
  const bars: Array<{ start: number; end: number; meanE: number; maxDb: number }> = [];
  for (let i = 0; i + 1 < grid.barStartsSec.length; i++) {
    const b0 = grid.barStartsSec[i];
    const b1 = grid.barStartsSec[i + 1];
    if (b1 <= rangeStart + 1e-4 || b0 >= rangeEnd - 1e-4) continue;
    const s0 = Math.max(b0, rangeStart);
    const s1 = Math.min(b1, rangeEnd);
    const f0 = Math.min(analysis.energy.length, Math.floor(Math.max(0, s0 - audioClipStartSec) / hop));
    const f1 = Math.min(analysis.energy.length, Math.ceil(Math.max(0, s1 - audioClipStartSec) / hop));
    let sum = 0;
    let maxDb = -120;
    for (let f = f0; f < f1; f++) {
      sum += analysis.energy[f];
      if ((analysis.rms_dbfs[f] ?? -120) > maxDb) maxDb = analysis.rms_dbfs[f];
    }
    bars.push({
      start: s0,
      end: s1,
      meanE: f1 > f0 ? sum / (f1 - f0) : 0,
      maxDb,
    });
  }
  if (bars.length === 0) return [];

  const pb = phraseBars === 4 || phraseBars === 8 || phraseBars === 16 ? phraseBars : 8;
  const phrases: Array<{ start: number; end: number; tier: EnergyTier; meanE: number; barCount: number }> = [];
  for (let i = 0; i < bars.length; i += pb) {
    const slice = bars.slice(i, i + pb);
    const meanE = slice.reduce((a, b) => a + b.meanE, 0) / slice.length;
    const maxDb = slice.reduce((a, b) => Math.max(a, b.maxDb), -120);
    phrases.push({
      start: slice[0].start,
      end: slice[slice.length - 1].end,
      tier: classifyEnergyTier(meanE, maxDb, profile),
      meanE,
      barCount: slice.length,
    });
  }

  const merged: typeof phrases = [];
  for (const ph of phrases) {
    const last = merged[merged.length - 1];
    if (last && last.tier === ph.tier) {
      const tot = last.barCount + ph.barCount;
      last.meanE = (last.meanE * last.barCount + ph.meanE * ph.barCount) / tot;
      last.end = ph.end;
      last.barCount = tot;
    } else {
      merged.push({ ...ph });
    }
  }

  const hasHigh = merged.some((z) => z.tier === "high");
  const firstHigh = merged.findIndex((z) => z.tier === "high");
  let lastHigh = -1;
  for (let i = merged.length - 1; i >= 0; i--) {
    if (merged[i].tier === "high") {
      lastHigh = i;
      break;
    }
  }
  let highestIdx = 0;
  for (let i = 1; i < merged.length; i++) {
    if (merged[i].meanE > merged[highestIdx].meanE) highestIdx = i;
  }

  if (vocabulary === "song") {
    const sections: Array<SectionKind | null> = merged.map((z) =>
      hasHigh && z.tier === "high" ? "chorus" : null,
    );
    if (hasHigh) {
      for (let i = 0; i + 1 < merged.length; i++) {
        if (merged[i].tier !== "high" && sections[i + 1] === "chorus") {
          const isFirstLowIntro =
            i === 0 && (merged[i].tier === "silence" || merged[i].tier === "low");
          if (!isFirstLowIntro && (i > 0 || (merged[i].barCount <= 8 && merged.length > 2))) {
            sections[i] = "pre_chorus";
          }
        }
      }
      let lastValleyBeforeLastChorus = -1;
      for (let i = firstHigh + 1; i < lastHigh; i++) {
        if (sections[i] === null) lastValleyBeforeLastChorus = i;
      }
      let chorusesSeen = 0;
      for (let i = 0; i < merged.length; i++) {
        if (sections[i] === "chorus") {
          chorusesSeen++;
          continue;
        }
        if (sections[i] !== null) continue;
        if (i < firstHigh) {
          sections[i] =
            i === 0 && (firstHigh > 1 || merged[i].tier === "silence")
              ? "intro"
              : "verse";
        } else if (i > lastHigh) {
          sections[i] = "outro";
        } else if (i === lastValleyBeforeLastChorus && chorusesSeen >= 2) {
          sections[i] = "bridge";
        } else {
          sections[i] = "verse";
        }
      }
    } else {
      for (let i = 0; i < merged.length; i++) {
        if (i === highestIdx) sections[i] = "chorus";
        else if (i === 0) sections[i] = "intro";
        else if (merged.length > 1 && i === merged.length - 1) sections[i] = "outro";
        else sections[i] = "verse";
      }
    }

    return merged.map((z, idx) => ({
      id: `z_${idx + 1}`,
      start_sec: z.start,
      end_sec: z.end,
      section: sections[idx] ?? "verse",
      detected_tier: z.tier,
      tier_override: null,
      user_edited: false,
    }));
  }

  return merged.map((z, idx) => {
    let section: SectionKind = "breakdown";
    if (hasHigh) {
      if (z.tier === "high") section = "drop";
      else if (idx + 1 < merged.length && merged[idx + 1].tier === "high") section = "build";
      else if (idx < firstHigh) section = "intro";
      else if (idx > lastHigh) section = "outro";
      else section = "breakdown";
    } else {
      if (idx === highestIdx) section = "drop";
      else if (idx === 0) section = "intro";
      else if (merged.length > 1 && idx === merged.length - 1) section = "outro";
      else section = "breakdown";
    }
    return {
      id: `z_${idx + 1}`,
      start_sec: z.start,
      end_sec: z.end,
      section,
      detected_tier: z.tier,
      tier_override: null,
      user_edited: false,
    };
  });
}

export function generateAutoTimelineFallback(
  show: ShowStateDto,
  tl: TimelineDef,
  profile: EnergyProfileDef,
): { timeline: TimelineDef; report: AutoTimelineReport } {
  const settings: AutoTimelineSettingsDef = {
    ...DEFAULT_AUTO_TIMELINE_SETTINGS,
    ...(tl.auto_settings ?? {}),
  };
  const zones = tl.auto_zones ?? [];
  if (zones.length === 0) {
    throw new Error("Detect zones first");
  }

  const colorBankSet = new Set(show.autopilot_color_banks ?? []);
  const colorScenes = show.scenes.filter(
    (s) => s.bank && colorBankSet.has(s.bank),
  );
  const fallbackSceneId = show.scenes[0]?.id ?? null;

  const colorClips: ClipDef[] = [];
  const fxClips: ClipDef[] = [];
  const markers: TimelineMarkerDef[] = settings.generate_markers
    ? [
        ...(tl.markers ?? []).filter((m) => !m.id.startsWith("auto_mk_")),
        ...zones.map((z) => ({
          id: `auto_mk_${z.id}`,
          time_sec: z.start_sec,
          label: SECTION_LABELS[z.section],
          color: SECTION_COLORS[z.section],
        })),
      ].sort((a, b) => a.time_sec - b.time_sec)
    : tl.markers ?? [];

  zones.forEach((z, idx) => {
    const tier = z.tier_override ?? z.detected_tier;
    const dur = Math.max(0.1, z.end_sec - z.start_sec);
    const fade = Math.min(0.4, dur * 0.25);

    if (settings.color_underlay && tier !== "silence") {
      const colSc = colorScenes.length > 0 ? colorScenes[idx % colorScenes.length].id : fallbackSceneId;
      if (colSc) {
        colorClips.push({
          ref_scene: colSc,
          ref_block: null,
          palette_override: null,
          start_sec: z.start_sec,
          duration_sec: dur,
          fade_in_sec: fade,
          fade_out_sec: fade,
          inline_fx: [],
        });
      }
    }

    const pool = resolveTierSceneIds(
      show.scenes,
      show.bank_energy_tiers,
      profile,
      tier,
    );
    const picked = pool.length > 0 ? pool[(idx + settings.seed) % pool.length] : fallbackSceneId;
    if (picked) {
      fxClips.push({
        ref_scene: picked,
        ref_block: null,
        palette_override: null,
        start_sec: z.start_sec,
        duration_sec: dur,
        fade_in_sec: fade,
        fade_out_sec: fade,
        inline_fx: [],
      });
    }
  });

  const applyResolveCrossfades = (clips: ClipDef[]) => {
    clips.sort((a, b) => a.start_sec - b.start_sec);
    for (let i = 0; i + 1 < clips.length; i++) {
      const cur = clips[i];
      const next = clips[i + 1];
      const curEnd = cur.start_sec + cur.duration_sec;
      if (Math.abs(next.start_sec - curEnd) <= 1e-3) {
        const xfade = Math.min(next.fade_in_sec, cur.duration_sec, next.duration_sec);
        if (xfade > 1e-4) {
          next.transition_in_sec = Number(xfade.toFixed(3));
          cur.fade_out_sec = 0;
          next.fade_in_sec = 0;
        } else {
          cur.fade_out_sec = 0;
          next.transition_in_sec = 0;
        }
      } else {
        next.transition_in_sec = 0;
      }
    }
    if (clips.length > 0) clips[0].transition_in_sec = 0;
  };
  applyResolveCrossfades(colorClips);
  applyResolveCrossfades(fxClips);

  const existingIds = new Set(tl.tracks.map((t) => t.id));
  const suffix =
    settings.track_mode === "new_tracks"
      ? (() => {
          let n = 2;
          while (existingIds.has(`auto_fx_t${n}`) || existingIds.has(`auto_color_t${n}`)) n++;
          return `_t${n}`;
        })()
      : "";
  const takeLabel = suffix ? ` (Take ${suffix.slice(2)})` : "";

  const newTracks: TrackDef[] = [];
  const tracksCreated: string[] = [];
  const tracksUpdated: string[] = [];

  if (settings.color_underlay) {
    newTracks.push({
      id: `auto_color${suffix}`,
      name: `Auto Color${takeLabel}`,
      track_type: "color",
      target_group: null,
      clips: colorClips,
    });
  }
  newTracks.push({
    id: `auto_fx${suffix}`,
    name: `Auto FX${takeLabel}`,
    track_type: "effect",
    target_group: null,
    clips: fxClips,
  });

  let nextTracks = [...tl.tracks];
  const toInsert: TrackDef[] = [];
  for (const nt of newTracks) {
    const existingIdx = nextTracks.findIndex((t) => t.id === nt.id);
    if (existingIdx >= 0 && settings.track_mode === "replace_generated") {
      nextTracks[existingIdx] = nt;
      tracksUpdated.push(nt.id);
    } else {
      toInsert.push(nt);
      tracksCreated.push(nt.id);
    }
  }

  if (toInsert.length > 0) {
    let lastMusicIdx = -1;
    nextTracks.forEach((t, i) => {
      if (t.track_type === "music") lastMusicIdx = i;
    });
    nextTracks.splice(lastMusicIdx + 1, 0, ...toInsert);
  }

  return {
    timeline: {
      ...tl,
      auto_settings: settings,
      markers,
      tracks: nextTracks,
    },
    report: {
      zones_used: zones.length,
      clips_created: colorClips.length + fxClips.length,
      tracks_created: tracksCreated,
      tracks_updated: tracksUpdated,
      materialized_scene_ids: [],
      warnings: [],
    },
  };
}
