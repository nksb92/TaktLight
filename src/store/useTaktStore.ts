import { create } from "zustand";
import { timelineAudioPlayer } from "../lib/audioEngine";
import { createAudioMidiSlice } from "./slices/audioMidiSlice";
import { createExternalControlSlice } from "./slices/externalControlSlice";
import { createFixturesSlice } from "./slices/fixturesSlice";
import { createHazerNetworkSlice } from "./slices/hazerNetworkSlice";
import { createLiveConsoleSlice } from "./slices/liveConsoleSlice";
import { createLiveSlice } from "./slices/liveSlice";
import { createPalettesSlice } from "./slices/palettesSlice";
import { createPatchSlice } from "./slices/patchSlice";
import { createProjectFilesSlice } from "./slices/projectFilesSlice";
import { createShowSlice } from "./slices/showSlice";
import { createStudioSlice } from "./slices/studioSlice";
import { createTimelineSlice } from "./slices/timelineSlice";
import { createUiSlice } from "./slices/uiSlice";
import {
clampUiScalePct,
createInitialState,
DEFAULT_STUDIO_LAYOUT,
isTauriEnvironment,
parkKey,
pathDisplayName,
} from "./storage";
import type { TaktStoreState } from "./types";

export * from "./types";
export {
clampUiScalePct,
DEFAULT_STUDIO_LAYOUT,
isTauriEnvironment,
parkKey,
pathDisplayName
};

export const useTaktStore = create<TaktStoreState>((set, get) => ({
  ...createInitialState(),
  ...createUiSlice(set, get),
  ...createShowSlice(set, get),
  ...createProjectFilesSlice(set, get),
  ...createFixturesSlice(set, get),
  ...createPatchSlice(set, get),
  ...createHazerNetworkSlice(set, get),
  ...createLiveSlice(set, get),
  ...createLiveConsoleSlice(set, get),
  ...createExternalControlSlice(set, get),
  ...createAudioMidiSlice(set, get),
  ...createTimelineSlice(set, get),
  ...createPalettesSlice(set, get),
  ...createStudioSlice(set, get),
}));


// Global Web Audio timeline playback sync (persists across workspace tab switches)
const _globalAudioSyncState = {
  playing: false,
  timelineId: null as string | null,
  anchorHeadSec: 0,
  anchorMs: 0,
};

useTaktStore.subscribe((state) => {
  const nowMs =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  const activeTl = state.activeTimelineId
    ? state.showState.timelines.find((t) => t.id === state.activeTimelineId) ??
      null
    : null;
  const shouldPlay = Boolean(activeTl && state.timelinePlaying);

  if (!shouldPlay || !activeTl) {
    if (_globalAudioSyncState.playing) {
      timelineAudioPlayer.stop();
    }
    _globalAudioSyncState.playing = false;
    _globalAudioSyncState.timelineId = activeTl?.id ?? null;
    _globalAudioSyncState.anchorHeadSec = state.timelinePlayheadSec;
    _globalAudioSyncState.anchorMs = nowMs;
    return;
  }

  const expectedStoreHead =
    state.timelinePlayheadSec +
    Math.max(0, (nowMs - state.timelinePlayheadAnchorMs) / 1000);
  const predictedSec = _globalAudioSyncState.playing
    ? _globalAudioSyncState.anchorHeadSec +
      Math.max(0, (nowMs - _globalAudioSyncState.anchorMs) / 1000)
    : -1;
  const drift = Math.abs(predictedSec - expectedStoreHead);

  if (
    !_globalAudioSyncState.playing ||
    _globalAudioSyncState.timelineId !== activeTl.id ||
    drift > 0.15
  ) {
    timelineAudioPlayer.startFrom(expectedStoreHead, activeTl.tracks);
    _globalAudioSyncState.playing = true;
    _globalAudioSyncState.timelineId = activeTl.id;
    _globalAudioSyncState.anchorHeadSec = expectedStoreHead;
    _globalAudioSyncState.anchorMs = nowMs;
  }
});

