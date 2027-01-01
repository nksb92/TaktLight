import { useEffect, useRef } from "react";
import {
  type LiveSceneClockSample,
  sampleLiveSceneClock,
} from "../../lib/fxPreviewLogic";
import type { FxBlockDef, SceneDef } from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";

/**
 * Drives imperative requestAnimationFrame updates for Studio FX inspector previews
 * without triggering React re-renders per frame.
 *
 * Runs one immediate frame whenever dependencies change, and schedules continuous
 * rAF frames only while the edited scene is playing (activeScenes or studioBlindMode)
 * or when `alwaysAnimate` is true (e.g. live audio capture active in AudioMeter).
 */
export function useLiveFxRaf(
  params: {
    enabled: boolean;
    alwaysAnimate?: boolean;
    selectedSceneId: string | null;
    selectedScene: SceneDef | null;
    selectedBlock: FxBlockDef | null;
  },
  onFrame: (clock: LiveSceneClockSample, nowPerfMs: number) => void,
): { isLivePlaying: boolean; isBlindPreview: boolean } {
  const activeScenes = useTaktStore((s) => s.activeScenes);
  const studioBlindMode = useTaktStore((s) => s.studioBlindMode);
  const speedFrozen = useTaktStore((s) => s.speedFrozen);

  const isActiveLive = Boolean(
    params.selectedSceneId &&
      activeScenes.some(
        (a) => a.scene_id === params.selectedSceneId && a.release_t_sec === null,
      ),
  );
  const isBlindPreview = Boolean(
    !isActiveLive && studioBlindMode && params.selectedSceneId,
  );
  const isLivePlaying = isActiveLive || isBlindPreview;
  const shouldLoop =
    params.enabled &&
    ((isLivePlaying && !speedFrozen) || Boolean(params.alwaysAnimate));

  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;

  const sceneRef = useRef(params.selectedScene);
  sceneRef.current = params.selectedScene;

  const blockRef = useRef(params.selectedBlock);
  blockRef.current = params.selectedBlock;

  const sceneIdRef = useRef(params.selectedSceneId);
  sceneIdRef.current = params.selectedSceneId;

  useEffect(() => {
    if (!params.enabled) return;

    const sampleAndRun = (nowPerfMs: number) => {
      const st = useTaktStore.getState();
      const clock = sampleLiveSceneClock({
        selectedSceneId: sceneIdRef.current,
        selectedScene: sceneRef.current,
        selectedBlock: blockRef.current,
        activeScenes: st.activeScenes,
        studioBlindMode: st.studioBlindMode,
        liveBpm: st.liveBpm,
        speedMultiplier: st.speedMultiplier,
        speedFrozen: st.speedFrozen,
        beatAnchorValue: st.beatAnchorValue,
        beatAnchorPerfMs: st.beatAnchorPerfMs,
        telemetryTSec: st.telemetry.tSec,
        nowPerfMs,
      });
      onFrameRef.current(clock, nowPerfMs);
    };

    const initialNow =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    sampleAndRun(initialNow);

    if (!shouldLoop || typeof requestAnimationFrame === "undefined") {
      return;
    }

    let rafId = 0;
    let active = true;
    const tick = (ts: number) => {
      if (!active) return;
      sampleAndRun(ts);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      active = false;
      cancelAnimationFrame(rafId);
    };
  }, [
    params.enabled,
    shouldLoop,
    isLivePlaying,
    isBlindPreview,
    params.selectedSceneId,
    params.selectedScene,
    params.selectedBlock,
  ]);

  return { isLivePlaying, isBlindPreview };
}
