import { sliceAutomationCurvesForTrim } from "./automationLogic";
import type { AutomationCurveDef, TrackDef, TrackType } from "./mixerLogic";

export const DEFAULT_TRACK_HEIGHT_PX = 56; // 1.0x (Effect, Color, Untyped)
export const DEFAULT_MUSIC_TRACK_HEIGHT_PX = 84; // 1.5x (Music)
export const MIN_TRACK_HEIGHT_PX = 56; // 1.0x minimum
export const MAX_TRACK_HEIGHT_PX = 196; // 3.5x maximum

export function clampTrackHeightPx(px: number): number {
  return Math.round(
    Math.max(MIN_TRACK_HEIGHT_PX, Math.min(MAX_TRACK_HEIGHT_PX, px)),
  );
}

export function getDefaultTrackHeightPx(trackType?: TrackType | null): number {
  return (trackType ?? "untyped") === "music"
    ? DEFAULT_MUSIC_TRACK_HEIGHT_PX
    : DEFAULT_TRACK_HEIGHT_PX;
}

export function resolveTrackHeightPx(
  track: Pick<TrackDef, "track_type" | "height_px">,
): number {
  if (track.height_px != null && Number.isFinite(track.height_px)) {
    return clampTrackHeightPx(track.height_px);
  }
  return getDefaultTrackHeightPx(track.track_type);
}

export interface TimeInterval {
  start_sec: number;
  duration_sec: number;
  fade_in_sec?: number;
  fade_out_sec?: number;
  transition_in_sec?: number;
  time_stretch?: boolean;
  source_duration_sec?: number | null;
  audio_file?: string | null;
  automation_curves?: AutomationCurveDef[];
}

const EPS = 1e-4;
export const ABUT_EPS_SEC = 0.005;

/**
 * Returns true when `prev` and `next` are non-audio lighting clips that touch (abut)
 * directly on the same track with zero overlap and zero gap.
 */
export function isAbuttingClipPair(
  prev: Pick<TimeInterval, "start_sec" | "duration_sec" | "audio_file">,
  next: Pick<TimeInterval, "start_sec" | "duration_sec" | "audio_file">,
): boolean {
  if (prev.audio_file || next.audio_file) return false;
  if (prev.duration_sec <= EPS || next.duration_sec <= EPS) return false;
  const prevEnd = prev.start_sec + prev.duration_sec;
  return Math.abs(next.start_sec - prevEnd) <= ABUT_EPS_SEC;
}

/**
 * Computes the maximum allowed centered crossfade duration (seconds) between
 * two abutting clips so back-to-back transitions never collide (`D/2 <= dur/2`).
 */
export function maxTransitionSecForPair(
  prev: Pick<TimeInterval, "duration_sec">,
  next: Pick<TimeInterval, "duration_sec">,
): number {
  return Number(Math.max(0, Math.min(prev.duration_sec, next.duration_sec)).toFixed(3));
}

/**
 * Returns the effective centered crossfade duration (seconds) for an adjacent pair `(prev, next)`,
 * or `0` if they do not abut or `next.transition_in_sec` is 0.
 */
export function getEffectiveTransitionSec(
  prev: Pick<TimeInterval, "start_sec" | "duration_sec" | "audio_file">,
  next: Pick<TimeInterval, "start_sec" | "duration_sec" | "audio_file" | "transition_in_sec">,
): number {
  const raw = next.transition_in_sec ?? 0;
  if (!(raw > EPS) || !isAbuttingClipPair(prev, next)) return 0;
  return Math.min(raw, Math.min(prev.duration_sec, next.duration_sec));
}

/**
 * Sanitizes `transition_in_sec` across a sorted track's clips:
 * - Clears `transition_in_sec` on clip 0 or any clip that no longer abuts its predecessor.
 * - Clamps active transitions to `min(prev.duration_sec, cur.duration_sec)`.
 */
export function sanitizeTrackTransitions<T extends TimeInterval>(clips: T[]): T[] {
  return clips.map((clip, idx) => {
    const raw = clip.transition_in_sec ?? 0;
    if (raw <= EPS) {
      return clip.transition_in_sec ? { ...clip, transition_in_sec: 0 } : clip;
    }
    if (idx === 0) {
      return { ...clip, transition_in_sec: 0 };
    }
    const prev = clips[idx - 1];
    if (!isAbuttingClipPair(prev, clip)) {
      return { ...clip, transition_in_sec: 0 };
    }
    const clamped = Number(
      Math.min(raw, maxTransitionSecForPair(prev, clip)).toFixed(3),
    );
    if (Math.abs(clamped - raw) > 1e-4) {
      return { ...clip, transition_in_sec: clamped };
    }
    return clip;
  });
}

/**
 * Performs a DaVinci Resolve-style rolling edit on the shared cut seam between two
 * abutting clips `(prev, cur)`. Moves the cut point to `desiredCutSec` (clamped so
 * both clips retain at least `minDur`), preserving zero gap, zero overlap, stretched
 * cycle speed, automation curve alignment, and crossfade duration (clamped only if
 * either clip shrinks below `baseTransitionInSec`).
 */
export function computeRolledCutPair<T extends TimeInterval>(
  prev: T,
  cur: T,
  desiredCutSec: number,
  baseTransitionInSec = cur.transition_in_sec ?? 0,
  minDur = 0.1,
): { prev: T; cur: T; cutSec: number } {
  const prevStart = Math.max(0, prev.start_sec);
  const curEnd = cur.start_sec + cur.duration_sec;
  const minCut = prevStart + minDur;
  const maxCut = Math.max(minCut, curEnd - minDur);
  const cutSec = Number(
    Math.max(minCut, Math.min(maxCut, desiredCutSec)).toFixed(6),
  );
  const nextPrevDur = Number(Math.max(minDur, cutSec - prevStart).toFixed(6));
  const nextCurDur = Number(Math.max(minDur, curEnd - cutSec).toFixed(6));
  const curDeltaStart = cutSec - cur.start_sec;

  const nextTrans =
    baseTransitionInSec > EPS
      ? Number(
          Math.min(
            baseTransitionInSec,
            Math.min(nextPrevDur, nextCurDur),
          ).toFixed(3),
        )
      : 0;

  const prevStretchPatch =
    prev.time_stretch &&
    prev.source_duration_sec &&
    prev.duration_sec > 0.05
      ? {
          source_duration_sec: Number(
            (nextPrevDur * (prev.source_duration_sec / prev.duration_sec)).toFixed(
              6,
            ),
          ),
        }
      : {};

  const curStretchPatch =
    cur.time_stretch &&
    cur.source_duration_sec &&
    cur.duration_sec > 0.05
      ? {
          source_duration_sec: Number(
            (nextCurDur * (cur.source_duration_sec / cur.duration_sec)).toFixed(
              6,
            ),
          ),
        }
      : {};

  const nextPrev: T = {
    ...prev,
    duration_sec: nextPrevDur,
    ...(prev.fade_in_sec !== undefined
      ? { fade_in_sec: Math.min(prev.fade_in_sec, nextPrevDur * 0.5) }
      : {}),
    ...(prev.fade_out_sec !== undefined
      ? {
          fade_out_sec:
            nextTrans > EPS
              ? 0
              : Math.min(prev.fade_out_sec, nextPrevDur * 0.5),
        }
      : {}),
    ...(prev.automation_curves !== undefined
      ? {
          automation_curves: sliceAutomationCurvesForTrim(
            prev.automation_curves,
            0,
            nextPrevDur,
          ),
        }
      : {}),
    ...prevStretchPatch,
  };

  const nextCur: T = {
    ...cur,
    start_sec: cutSec,
    duration_sec: nextCurDur,
    transition_in_sec: nextTrans,
    ...(cur.fade_in_sec !== undefined
      ? {
          fade_in_sec:
            nextTrans > EPS
              ? 0
              : Math.min(cur.fade_in_sec, nextCurDur * 0.5),
        }
      : {}),
    ...(cur.fade_out_sec !== undefined
      ? { fade_out_sec: Math.min(cur.fade_out_sec, nextCurDur * 0.5) }
      : {}),
    ...(cur.automation_curves !== undefined
      ? {
          automation_curves: sliceAutomationCurvesForTrim(
            cur.automation_curves,
            curDeltaStart,
            nextCurDur,
          ),
        }
      : {}),
    ...curStretchPatch,
  };

  return { prev: nextPrev, cur: nextCur, cutSec };
}

export function clipsOverlap(
  aStart: number,
  aDur: number,
  bStart: number,
  bDur: number,
): boolean {
  const aEnd = aStart + aDur;
  const bEnd = bStart + bDur;
  return aStart < bEnd - EPS && bStart < aEnd - EPS;
}

/**
 * Single-track NLE overwrite/trim resolution.
 * Places `incoming` onto a track containing `existingClips`:
 * - Non-overlapping clips remain untouched.
 * - Clips fully covered by `incoming` are removed.
 * - Clips partially overlapped at the start or end are trimmed cleanly.
 * - A clip completely encompassing `incoming` is split into left and right segments.
 * Returns the resulting sorted clip array with zero overlaps.
 */
export function applySingleTrackOverwrite<T extends TimeInterval>(
  incoming: T,
  existingClips: ReadonlyArray<T>,
  minDur = 0.05,
): { clips: T[]; insertedIndex: number } {
  const inStart = Number(Math.max(0, incoming.start_sec).toFixed(6));
  const inDur = Number(Math.max(minDur, incoming.duration_sec).toFixed(6));
  const inEnd = inStart + inDur;
  const normalizedIncoming: T = {
    ...incoming,
    start_sec: inStart,
    duration_sec: inDur,
  };

  const result: T[] = [];

  for (const clip of existingClips) {
    const cStart = Math.max(0, clip.start_sec);
    const cDur = Math.max(0, clip.duration_sec);
    const cEnd = cStart + cDur;

    // 1. No overlap
    if (cEnd <= inStart + EPS || cStart >= inEnd - EPS) {
      result.push(clip);
      continue;
    }

    // 2. Fully covered -> drop
    if (cStart >= inStart - EPS && cEnd <= inEnd + EPS) {
      continue;
    }

    const scaleSourceDur = (newDur: number) =>
      clip.time_stretch && clip.source_duration_sec != null && cDur > 1e-6
        ? {
            source_duration_sec: Number(
              (clip.source_duration_sec * (newDur / cDur)).toFixed(6),
            ),
          }
        : {};

    // 3. Encompassing -> split into left + right segments
    if (cStart < inStart - EPS && cEnd > inEnd + EPS) {
      const leftStart = Number(cStart.toFixed(6));
      const leftDur = Number(Math.max(0, inStart - leftStart).toFixed(6));
      const rightStart = Number(inEnd.toFixed(6));
      const rightDur = Number(Math.max(0, cEnd - rightStart).toFixed(6));
      if (leftDur >= minDur) {
        result.push({
          ...clip,
          start_sec: leftStart,
          duration_sec: leftDur,
          ...scaleSourceDur(leftDur),
          ...(clip.fade_in_sec !== undefined
            ? { fade_in_sec: Math.min(clip.fade_in_sec, leftDur * 0.5) }
            : {}),
          ...(clip.fade_out_sec !== undefined ? { fade_out_sec: 0 } : {}),
          ...(clip.automation_curves !== undefined
            ? {
                automation_curves: sliceAutomationCurvesForTrim(
                  clip.automation_curves,
                  0,
                  leftDur,
                ),
              }
            : {}),
        });
      }
      if (rightDur >= minDur) {
        result.push({
          ...clip,
          start_sec: rightStart,
          duration_sec: rightDur,
          ...scaleSourceDur(rightDur),
          ...(clip.transition_in_sec !== undefined ? { transition_in_sec: 0 } : {}),
          ...(clip.fade_in_sec !== undefined ? { fade_in_sec: 0 } : {}),
          ...(clip.fade_out_sec !== undefined
            ? { fade_out_sec: Math.min(clip.fade_out_sec, rightDur * 0.5) }
            : {}),
          ...(clip.automation_curves !== undefined
            ? {
                automation_curves: sliceAutomationCurvesForTrim(
                  clip.automation_curves,
                  rightStart - cStart,
                  rightDur,
                ),
              }
            : {}),
        });
      }
      continue;
    }

    // 4. Tail of existing clip overlapped -> trim end to inStart
    if (cStart < inStart - EPS && cEnd > inStart + EPS) {
      const nextStart = Number(cStart.toFixed(6));
      const nextDur = Number(Math.max(0, inStart - nextStart).toFixed(6));
      if (nextDur >= minDur) {
        result.push({
          ...clip,
          start_sec: nextStart,
          duration_sec: nextDur,
          ...scaleSourceDur(nextDur),
          ...(clip.fade_in_sec !== undefined
            ? { fade_in_sec: Math.min(clip.fade_in_sec, nextDur * 0.5) }
            : {}),
          ...(clip.fade_out_sec !== undefined
            ? { fade_out_sec: Math.min(clip.fade_out_sec, nextDur * 0.5) }
            : {}),
          ...(clip.automation_curves !== undefined
            ? {
                automation_curves: sliceAutomationCurvesForTrim(
                  clip.automation_curves,
                  0,
                  nextDur,
                ),
              }
            : {}),
        });
      }
      continue;
    }

    // 5. Head of existing clip overlapped -> trim start to inEnd
    if (cStart < inEnd - EPS && cEnd > inEnd + EPS) {
      const nextStart = Number(inEnd.toFixed(6));
      const nextDur = Number(Math.max(0, cEnd - nextStart).toFixed(6));
      if (nextDur >= minDur) {
        result.push({
          ...clip,
          start_sec: nextStart,
          duration_sec: nextDur,
          ...scaleSourceDur(nextDur),
          ...(clip.fade_in_sec !== undefined
            ? { fade_in_sec: Math.min(clip.fade_in_sec, nextDur * 0.5) }
            : {}),
          ...(clip.fade_out_sec !== undefined
            ? { fade_out_sec: Math.min(clip.fade_out_sec, nextDur * 0.5) }
            : {}),
          ...(clip.automation_curves !== undefined
            ? {
                automation_curves: sliceAutomationCurvesForTrim(
                  clip.automation_curves,
                  nextStart - cStart,
                  nextDur,
                ),
              }
            : {}),
        });
      }
    }
  }

  result.push(normalizedIncoming);
  result.sort((a, b) => a.start_sec - b.start_sec);
  const insertedIndex = result.indexOf(normalizedIncoming);
  const sanitized = sanitizeTrackTransitions(result);
  return { clips: sanitized, insertedIndex: Math.max(0, insertedIndex) };
}

/**
 * Computes the actual content duration of a timeline (end of the last clip across all tracks).
 */
export function computeTimelineContentDurationSec(
  tracks: ReadonlyArray<{ clips: ReadonlyArray<TimeInterval> }>,
): number {
  let maxEnd = 0;
  for (const trk of tracks) {
    for (const clip of trk.clips) {
      const end = Math.max(0, clip.start_sec) + Math.max(0, clip.duration_sec);
      if (end > maxEnd) maxEnd = end;
    }
  }
  return Number(maxEnd.toFixed(3));
}

/**
 * Computes the dynamic viewport duration for an infinite scrolling canvas:
 * always gives trailing breathing room past the last clip (minimum 32s).
 */
export function computeTimelineViewportDurationSec(
  tracks: ReadonlyArray<{ clips: ReadonlyArray<TimeInterval> }>,
  minSec = 32,
  tailPaddingSec = 8,
): number {
  const content = computeTimelineContentDurationSec(tracks);
  return Math.max(minSec, Math.ceil(content + tailPaddingSec));
}

export interface RulerTick {
  timeSec: number;
  label: string;
  isMajor: boolean;
}

/**
 * Computes zoom-adaptive ruler ticks based on pixels-per-second so zooming in/out
 * smoothly switches reference intervals (e.g. 30s -> 15s -> 10s -> 5s -> 2s -> 1s,
 * or 4 bars -> 2 bars -> 1 bar -> 1 beat).
 */
export function computeZoomAdaptiveRulerTicks(
  viewportDurationSec: number,
  pxPerSec: number,
  timeUnit: "beats" | "seconds",
  bpm: number,
  gridOffsetSec = 0,
  targetSpacingPx = 90,
): RulerTick[] {
  const safeDur = Math.max(0.1, viewportDurationSec);
  const safePxPerSec = Math.max(1, pxPerSec);
  const minSecStep = targetSpacingPx / safePxPerSec;

  if (timeUnit === "seconds") {
    const candidates = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120];
    const step =
      candidates.find((c) => c >= minSecStep) ??
      candidates[candidates.length - 1];
    const ticks: RulerTick[] = [];
    for (let t = 0; t <= safeDur + 1e-6; t += step) {
      const rounded = Number(t.toFixed(2));
      ticks.push({
        timeSec: rounded,
        label: rounded >= 60
          ? `${Math.floor(rounded / 60)}:${String(Math.round(rounded % 60)).padStart(2, "0")}`
          : `${rounded}s`,
        isMajor: true,
      });
    }
    return ticks;
  }

  const safeBpm = Math.max(20, bpm || 120);
  const secPerBeat = 60 / safeBpm;
  const beatCandidates = [1, 2, 4, 8, 16, 32, 64];
  const beatStep =
    beatCandidates.find((b) => b * secPerBeat >= minSecStep) ??
    beatCandidates[beatCandidates.length - 1];

  const ticks: RulerTick[] = [];
  const startBeat = Math.max(0, Math.floor((-gridOffsetSec) / secPerBeat));
  for (let b = startBeat; ; b += beatStep) {
    const t = gridOffsetSec + b * secPerBeat;
    if (t > safeDur + 1e-6) break;
    if (t < -1e-6) continue;
    const bar = Math.floor(b / 4) + 1;
    const beatInBar = (b % 4) + 1;
    const label = beatStep >= 4 ? `${bar}.1` : `${bar}.${beatInBar}`;
    ticks.push({
      timeSec: Number(Math.max(0, t).toFixed(6)),
      label,
      isMajor: Math.abs(b % 4) < 1e-4,
    });
  }
  return ticks;
}

/**
 * Computes relative cycle-repeat boundary offsets (in seconds from clip start)
 * for visualizing an FX scene's natural cycle duration inside a timeline clip.
 * Returns an empty array when timeStretch is enabled (1 stretched cycle fills the clip).
 */
export function computeEffectCycleBoundaries(
  clipDurationSec: number,
  naturalCycleSec: number,
  timeStretch: boolean,
): number[] {
  if (timeStretch || naturalCycleSec <= 0.05 || clipDurationSec <= naturalCycleSec + 1e-4) {
    return [];
  }
  const boundaries: number[] = [];
  const maxLines = 64;
  for (let t = naturalCycleSec; t < clipDurationSec - 1e-4; t += naturalCycleSec) {
    boundaries.push(t);
    if (boundaries.length >= maxLines) break;
  }
  return boundaries;
}

export type SnapGridSubdivision = "bar" | "beat" | "half" | "quarter";

/**
 * Eliminates floating-point rounding artifacts like 15.999 or 0.001 when converting
 * seconds back to musical beats (snapping within 0.005 beats of a 1/4-beat grid).
 */
export function cleanBeatValue(rawBeats: number): number {
  const nearestQuarter = Math.round(rawBeats * 4) / 4;
  if (Math.abs(rawBeats - nearestQuarter) < 0.005) {
    return Number(nearestQuarter.toFixed(2));
  }
  return Number(rawBeats.toFixed(3));
}

/**
 * Converts an absolute timeline timestamp (seconds) to beat position relative to
 * the timeline's beat-grid phase (`gridOffsetSec`), so Beat 0.0 === Bar 1.1 and
 * Beat 32.0 === Bar 9.1 pixel-for-pixel.
 */
export function secToGridBeats(
  sec: number,
  bpm: number,
  gridOffsetSec = 0,
): number {
  const safeBpm = Math.max(20, bpm || 120);
  return cleanBeatValue(((sec - gridOffsetSec) * safeBpm) / 60);
}

export function gridBeatsToSec(
  beats: number,
  bpm: number,
  gridOffsetSec = 0,
): number {
  const safeBpm = Math.max(20, bpm || 120);
  return Number(Math.max(0, gridOffsetSec + (beats * 60) / safeBpm).toFixed(6));
}

export function secToDurationBeats(sec: number, bpm: number): number {
  const safeBpm = Math.max(20, bpm || 120);
  return cleanBeatValue((sec * safeBpm) / 60);
}

export function durationBeatsToSec(beats: number, bpm: number): number {
  const safeBpm = Math.max(20, bpm || 120);
  return Number(Math.max(0.05, (beats * 60) / safeBpm).toFixed(6));
}

/**
 * Generates snap grid timestamps aligned to `gridOffsetSec` for the chosen
 * musical subdivision: Bar (4 beats), Beat (1 beat), 1/2 Beat, or 1/4 Beat.
 */
export function computeSnapGridMarkers(
  viewportDurationSec: number,
  bpm: number,
  gridOffsetSec = 0,
  subdivision: SnapGridSubdivision = "beat",
): number[] {
  const safeDur = Math.max(0.1, viewportDurationSec);
  const safeBpm = Math.max(20, bpm || 120);
  const secPerBeat = 60 / safeBpm;
  const mult =
    subdivision === "bar"
      ? 4
      : subdivision === "half"
        ? 0.5
        : subdivision === "quarter"
          ? 0.25
          : 1;
  const stepSec = secPerBeat * mult;
  const markers: number[] = [0];
  for (let t = Math.max(0, gridOffsetSec); t <= safeDur + 1e-6; t += stepSec) {
    markers.push(Number(t.toFixed(6)));
  }
  return markers;
}

/**
 * Finds the closest non-overlapping start time in [0, timelineDuration - duration]
 * for a clip of `duration` against `otherClips`.
 * Returns `null` if no free gap on the track can accommodate `duration`.
 */
export function resolveNonOverlappingStart(
  desiredStart: number,
  duration: number,
  otherClips: ReadonlyArray<TimeInterval>,
  timelineDuration: number,
): number | null {
  const safeDur = Math.max(0.1, duration);
  const maxStart = Math.max(0, timelineDuration - safeDur);
  const clampedDesired = Math.max(0, Math.min(maxStart, desiredStart));

  const sorted = otherClips
    .map((c) => ({
      start: Math.max(0, c.start_sec),
      end: Math.min(timelineDuration, c.start_sec + Math.max(0.05, c.duration_sec)),
    }))
    .filter((iv) => iv.end > iv.start + EPS)
    .sort((a, b) => a.start - b.start);

  const hasOverlap = sorted.some((iv) =>
    clipsOverlap(clampedDesired, safeDur, iv.start, iv.end - iv.start),
  );
  if (!hasOverlap) {
    return Number(clampedDesired.toFixed(3));
  }

  const merged: Array<{ start: number; end: number }> = [];
  for (const iv of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && iv.start <= prev.end + EPS) {
      prev.end = Math.max(prev.end, iv.end);
    } else {
      merged.push({ ...iv });
    }
  }

  const gaps: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const iv of merged) {
    if (iv.start > cursor + EPS) {
      gaps.push({ start: cursor, end: iv.start });
    }
    cursor = Math.max(cursor, iv.end);
  }
  if (timelineDuration > cursor + EPS) {
    gaps.push({ start: cursor, end: timelineDuration });
  }

  let bestStart: number | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const gap of gaps) {
    if (gap.end - gap.start + EPS < safeDur) continue;
    const candidate = Math.max(
      gap.start,
      Math.min(gap.end - safeDur, clampedDesired),
    );
    const dist = Math.abs(candidate - clampedDesired);
    if (dist < bestDist - 1e-6) {
      bestDist = dist;
      bestStart = candidate;
    }
  }

  return bestStart === null ? null : Number(Math.max(0, bestStart).toFixed(3));
}

export function clampTrimStartNonOverlapping(
  desiredStart: number,
  fixedEnd: number,
  otherClips: ReadonlyArray<TimeInterval>,
  minDur = 0.1,
): number {
  let floorStart = 0;
  for (const c of otherClips) {
    const end = c.start_sec + c.duration_sec;
    if (end <= fixedEnd + EPS && end > floorStart) {
      floorStart = end;
    }
  }
  const maxAllowed = Math.max(floorStart, fixedEnd - minDur);
  return Number(
    Math.max(floorStart, Math.min(maxAllowed, desiredStart)).toFixed(6),
  );
}

export function clampTrimEndNonOverlapping(
  fixedStart: number,
  desiredEnd: number,
  otherClips: ReadonlyArray<TimeInterval>,
  maxEnd = Number.POSITIVE_INFINITY,
  minDur = 0.1,
): number {
  let ceilEnd = maxEnd;
  for (const c of otherClips) {
    if (c.start_sec >= fixedStart - EPS && c.start_sec < ceilEnd) {
      ceilEnd = c.start_sec;
    }
  }
  const minAllowed = Math.min(ceilEnd, fixedStart + minDur);
  return Number(
    Math.max(minAllowed, Math.min(ceilEnd, desiredEnd)).toFixed(6),
  );
}

/**
 * Ensures there is always at least one empty `untyped` track below the lowest
 * track that currently contains clips.
 */
export function ensureTrailingEmptyTrack(tracks: TrackDef[]): TrackDef[] {
  if (tracks.length === 0) {
    return [
      {
        id: "trk_1",
        name: "Track 1",
        track_type: "untyped",
        target_group: "all",
        clips: [],
      },
    ];
  }

  let lastUsedIdx = -1;
  for (let i = tracks.length - 1; i >= 0; i--) {
    if (tracks[i].clips.length > 0) {
      lastUsedIdx = i;
      break;
    }
  }
  if (lastUsedIdx === -1) {
    return tracks;
  }

  const hasFreeBelow = tracks
    .slice(lastUsedIdx + 1)
    .some(
      (t) =>
        t.clips.length === 0 && (t.track_type ?? "untyped") === "untyped",
    );
  if (hasFreeBelow) {
    return tracks;
  }

  let maxTrackNum = tracks.length;
  for (const tr of tracks) {
    const m = tr.name.match(/^Track\s+(\d+)$/i);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxTrackNum) maxTrackNum = n;
    }
  }
  const nextNum = maxTrackNum + 1;
  const candidateId = `trk_${nextNum}`;
  const id = tracks.some((t) => t.id === candidateId)
    ? `trk_${Date.now()}_${nextNum}`
    : candidateId;

  return [
    ...tracks,
    {
      id,
      name: `Track ${nextNum}`,
      track_type: "untyped",
      target_group: "all",
      clips: [],
    },
  ];
}

export type SnapTargetKind = "beat" | "kick" | "snare" | "clip" | "marker";

export interface SnapTarget {
  time_sec: number;
  kind: SnapTargetKind;
}

const SNAP_KIND_PRIORITY: Record<SnapTargetKind, number> = {
  marker: 4,
  snare: 3,
  kick: 3,
  beat: 2,
  clip: 1,
};

export function computeSnapThresholdSec(
  pxPerSec: number,
  maxPx = 10,
): number {
  return Math.max(0.04, Math.min(0.22, maxPx / Math.max(1, pxPerSec)));
}

export function buildTimelineSnapTargets(args: {
  viewportDurationSec: number;
  effectiveBpm: number;
  gridOffsetSec: number;
  snapGrid: SnapGridSubdivision;
  showBeats: boolean;
  showKicks: boolean;
  showSnares: boolean;
  transients: ReadonlyArray<{ time_sec: number; band: "kick" | "snare" }>;
  tracks: ReadonlyArray<TrackDef>;
  markers?: ReadonlyArray<{ time_sec: number }>;
  excludeClip?: { trackId: string; clipIndex: number } | null;
  excludeClips?: ReadonlyArray<{ trackId: string; clipIndex: number }>;
}): SnapTarget[] {
  const targets: SnapTarget[] = [];

  if (args.markers) {
    for (const mk of args.markers) {
      if (Number.isFinite(mk.time_sec) && mk.time_sec >= 0) {
        targets.push({ time_sec: mk.time_sec, kind: "marker" });
      }
    }
  }

  if (args.showBeats) {
    const gridTimes = computeSnapGridMarkers(
      args.viewportDurationSec,
      args.effectiveBpm,
      args.gridOffsetSec,
      args.snapGrid,
    );
    for (const time_sec of gridTimes) {
      targets.push({ time_sec, kind: "beat" });
    }
  }

  for (const m of args.transients) {
    if ((m.band === "kick" && args.showKicks) || (m.band === "snare" && args.showSnares)) {
      targets.push({ time_sec: m.time_sec, kind: m.band });
    }
  }

  for (const trk of args.tracks) {
    for (let idx = 0; idx < trk.clips.length; idx++) {
      if (
        args.excludeClip &&
        trk.id === args.excludeClip.trackId &&
        idx === args.excludeClip.clipIndex
      ) {
        continue;
      }
      if (
        args.excludeClips?.some(
          (ex) => ex.trackId === trk.id && ex.clipIndex === idx,
        )
      ) {
        continue;
      }
      const c = trk.clips[idx];
      targets.push({ time_sec: c.start_sec, kind: "clip" });
      targets.push({ time_sec: c.start_sec + c.duration_sec, kind: "clip" });
    }
  }

  return targets;
}

export function snapTimeSecToTargets(
  timeSec: number,
  targets: ReadonlyArray<SnapTarget>,
  maxDistanceSec = 0.15,
): { time_sec: number; snappedTo: SnapTarget | null } {
  let bestTarget: SnapTarget | null = null;
  let bestDist = maxDistanceSec;

  for (const target of targets) {
    const dist = Math.abs(timeSec - target.time_sec);
    if (dist > bestDist + 1e-4) continue;
    if (dist <= bestDist - 1e-4) {
      bestDist = dist;
      bestTarget = target;
    } else if (dist <= maxDistanceSec) {
      const candPriority = SNAP_KIND_PRIORITY[target.kind];
      const bestPriority = bestTarget ? SNAP_KIND_PRIORITY[bestTarget.kind] : -1;
      if (!bestTarget || candPriority > bestPriority || (candPriority === bestPriority && dist < bestDist)) {
        bestDist = dist;
        bestTarget = target;
      }
    }
  }

  if (!bestTarget) {
    return {
      time_sec: Number(timeSec.toFixed(4)),
      snappedTo: null,
    };
  }

  return {
    time_sec: Number(bestTarget.time_sec.toFixed(4)),
    snappedTo: bestTarget,
  };
}

export type AutoFillCadence = 1 | 2 | 4;

/**
 * Selects non-overlapping auto-fill timestamps according to cadence (every 1st/2nd/4th hit)
 * and optional maximum hit count (when limited, counts forward from `startFromSec`).
 */
export function selectAutoFillHitTimes(args: {
  hitTimes: ReadonlyArray<number>;
  startFromSec: number;
  cadence: AutoFillCadence;
  offset?: number;
  maxCount: number | null;
  minGapSec: number;
}): number[] {
  const safeStart = Math.max(0, args.startFromSec);
  const safeGap = Math.max(0.01, args.minGapSec);
  const safeOffset = Math.max(0, Math.min(args.cadence - 1, Math.floor(args.offset ?? 0)));
  const sorted = [...args.hitTimes].sort((a, b) => a - b);

  const nonOverlapping: number[] = [];
  let lastEnd = -1;
  for (const t of sorted) {
    if (args.maxCount !== null && t < safeStart - 1e-3) continue;
    if (t >= lastEnd - 1e-3) {
      nonOverlapping.push(t);
      lastEnd = t + safeGap;
    }
  }

  const cadenced = nonOverlapping.filter((_, idx) => idx % args.cadence === safeOffset);
  if (args.maxCount !== null) {
    return cadenced.slice(0, Math.max(1, Math.floor(args.maxCount)));
  }
  return cadenced;
}

export type WaveformRenderMode = "three_band" | "rgb" | "mono";

export const WAVEFORM_RENDER_MODES: readonly WaveformRenderMode[] = [
  "three_band",
  "rgb",
  "mono",
] as const;

export function nextWaveformRenderMode(
  current: WaveformRenderMode,
): WaveformRenderMode {
  const idx = WAVEFORM_RENDER_MODES.indexOf(current);
  return WAVEFORM_RENDER_MODES[(idx + 1) % WAVEFORM_RENDER_MODES.length];
}

export function formatWaveformRenderModeLabel(mode: WaveformRenderMode): string {
  switch (mode) {
    case "three_band":
      return "3-Band";
    case "rgb":
      return "RGB";
    case "mono":
      return "Mono";
  }
}

/**
 * Computes a club-standard DJ RGB waveform color from normalized Low/Mid/High
 * spectral amplitudes (Red = Low/Bass, Green = Mid, Blue/Cyan = High,
 * Orange/Yellow = Low+Mid, Cyan = Mid+High, White = full spectrum).
 */
export function computeRgbWaveformColor(
  low: number,
  mid: number,
  high: number,
): string {
  const lo = Number.isFinite(low) ? Math.max(0, Math.min(1, low)) : 0;
  const mi = Number.isFinite(mid) ? Math.max(0, Math.min(1, mid)) : 0;
  const hi = Number.isFinite(high) ? Math.max(0, Math.min(1, high)) : 0;
  const peak = Math.max(lo, mi, hi);
  if (peak <= 1e-4) {
    return "rgb(56, 189, 248)";
  }
  // Peak-normalize with contrast emphasis so the dominant frequency band stays vivid
  const cr = (lo / peak) ** 1.6;
  const cg = (mi / peak) ** 1.6;
  const cb = (hi / peak) ** 1.6;
  const r = Math.min(255, Math.round(cr * 255 + (1 - cr) * Math.max(cg, cb) * 24));
  const g = Math.min(255, Math.round(cg * 240 + cb * 128 * (1 - cr * 0.5) + cr * 20));
  const b = Math.min(255, Math.round(cb * 255 + (1 - cb) * Math.max(cr, cg) * 16));
  return `rgb(${Math.max(0, r)}, ${Math.max(0, g)}, ${Math.max(0, b)})`;
}

/**
 * Samples Low/Mid/High spectral envelopes across `[startIdx, endIdx)`.
 * - When zoomed out (`endIdx - startIdx >= 1`): returns max-envelope across covered bins.
 * - When zoomed in (`endIdx - startIdx < 1`): linearly interpolates between adjacent bins
 *   to eliminate blocky stair-stepping at high Timeline zoom levels.
 */
export function sampleBandPeaksForColumn(
  bandPeaks: ReadonlyArray<{ low: number; mid: number; high: number }>,
  startIdx: number,
  endIdx: number,
): { low: number; mid: number; high: number } {
  const len = bandPeaks.length;
  if (len === 0) {
    return { low: 0, mid: 0, high: 0 };
  }
  const span = endIdx - startIdx;
  if (span < 1.0 && len > 1) {
    const center = Math.max(0, Math.min(len - 1, (startIdx + endIdx) * 0.5));
    const i0 = Math.floor(center);
    const i1 = Math.min(len - 1, i0 + 1);
    const t = center - i0;
    const a = bandPeaks[i0];
    const b = bandPeaks[i1];
    return {
      low: a.low + (b.low - a.low) * t,
      mid: a.mid + (b.mid - a.mid) * t,
      high: a.high + (b.high - a.high) * t,
    };
  }
  const s = Math.max(0, Math.min(len - 1, Math.floor(startIdx)));
  const e = Math.max(s + 1, Math.min(len, Math.ceil(endIdx)));
  let low = 0;
  let mid = 0;
  let high = 0;
  for (let i = s; i < e; i++) {
    const bp = bandPeaks[i];
    if (!bp) continue;
    if (bp.low > low) low = bp.low;
    if (bp.mid > mid) mid = bp.mid;
    if (bp.high > high) high = bp.high;
  }
  return { low, mid, high };
}

const AUDIO_FILE_EXT_RE = /\.(wav|mp3|flac|ogg|m4a|aac|opus|aif|aiff)$/i;

export function isSupportedAudioFilePath(path: string): boolean {
  return AUDIO_FILE_EXT_RE.test(path.trim());
}

/**
 * Extracts the first dropped `File` object from `dataTransfer.files` or `dataTransfer.items`
 * (some WebKitGTK versions expose files via `items[i].getAsFile()` even when `files` is empty).
 */
export function extractDroppedFile(
  dataTransfer: Pick<DataTransfer, "files" | "items"> | null | undefined,
): File | null {
  if (!dataTransfer) return null;
  if (dataTransfer.files && dataTransfer.files.length > 0 && dataTransfer.files[0]) {
    return dataTransfer.files[0];
  }
  if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (let i = 0; i < dataTransfer.items.length; i++) {
      const item = dataTransfer.items[i];
      if (item && item.kind === "file" && typeof item.getAsFile === "function") {
        const file = item.getAsFile();
        if (file) return file;
      }
    }
  }
  return null;
}

/**
 * Extracts local audio file paths from `text/uri-list`, `x-special/gnome-copied-files`,
 * or `file://` drag payloads (used by Linux WebKitGTK where `dataTransfer.files` is often empty).
 */
export function extractDroppedAudioPaths(
  dataTransfer: Pick<DataTransfer, "getData"> | null | undefined,
): string[] {
  if (!dataTransfer) return [];
  const rawUriList = dataTransfer.getData("text/uri-list") || "";
  const rawGnome = dataTransfer.getData("x-special/gnome-copied-files") || "";
  const rawPlain = dataTransfer.getData("text/plain") || "";
  const candidates = `${rawUriList}\n${rawGnome}\n${rawPlain}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !line.startsWith("#") &&
        line !== "copy" &&
        line !== "cut",
    );

  const paths: string[] = [];
  for (const entry of candidates) {
    let localPath: string | null = null;
    if (/^file:\/\//i.test(entry)) {
      let stripped = entry.replace(/^file:\/\/localhost/i, "").replace(/^file:\/\//i, "");
      try {
        stripped = decodeURIComponent(stripped);
      } catch {
        // Keep raw if percent-encoding is malformed
      }
      // Windows file URI: /C:/Users/... -> C:/Users/...
      if (/^\/[A-Za-z]:\//.test(stripped)) {
        stripped = stripped.slice(1);
      }
      localPath = stripped;
    } else if (/^(\/|~\/|[A-Za-z]:[\\/])/.test(entry) && AUDIO_FILE_EXT_RE.test(entry)) {
      localPath = entry;
    }
    if (localPath && AUDIO_FILE_EXT_RE.test(localPath) && !paths.includes(localPath)) {
      paths.push(localPath);
    }
  }
  return paths;
}

export function resolveNativeAudioDropTarget(
  paths: readonly string[],
  x: number,
  y: number,
  viewportWidthPx: number,
  viewportDurationSec: number,
  fallbackPlayheadSec: number,
): { audioPath: string; targetTrackId: string; dropSec: number } | null {
  const audioPath = paths.find((p) => isSupportedAudioFilePath(p));
  if (!audioPath) return null;

  let targetTrackId = "__new__";
  let dropSec = Number(fallbackPlayheadSec.toFixed(3));
  if (typeof document !== "undefined" && typeof document.elementsFromPoint === "function") {
    const els = document.elementsFromPoint(x, y);
    const laneEl = els.find((el) => el.hasAttribute("data-track-lane-id"));
    const newZoneEl = els.find(
      (el) => el.getAttribute("data-testid") === "timeline-new-track-dropzone",
    );
    const hitEl = laneEl ?? newZoneEl;
    if (laneEl) {
      targetTrackId = laneEl.getAttribute("data-track-lane-id") || "__new__";
    }
    if (hitEl) {
      const rect = hitEl.getBoundingClientRect();
      const vw = rect.width > 10 ? rect.width : viewportWidthPx;
      if (rect.width > 10 && Number.isFinite(x)) {
        const frac = Math.max(0, Math.min(1, (x - rect.left) / vw));
        dropSec = Number((frac * viewportDurationSec).toFixed(3));
      }
    }
  }
  return { audioPath, targetTrackId, dropSec };
}

/**
 * Returns true when an external OS file drag had its file list and URI payload
 * redacted by the WebView (e.g. Linux WebKitGTK 4.1 with `dragDropEnabled: false`).
 */
export function isRedactedExternalFileDrop(
  dataTransfer: Pick<DataTransfer, "types" | "files" | "items" | "getData"> | null | undefined,
): boolean {
  if (!dataTransfer) return false;
  const types = Array.from(dataTransfer.types ?? []);
  const looksExternal =
    types.includes("Files") ||
    types.includes("text/uri-list") ||
    types.includes("x-special/gnome-copied-files");
  if (!looksExternal) return false;
  if (extractDroppedFile(dataTransfer)) return false;
  const rawUri = (dataTransfer.getData("text/uri-list") || "").trim();
  const rawGnome = (dataTransfer.getData("x-special/gnome-copied-files") || "").trim();
  const rawPlain = (dataTransfer.getData("text/plain") || "").trim();
  return rawUri.length === 0 && rawGnome.length === 0 && rawPlain.length === 0;
}
