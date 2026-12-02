import { useEffect, useState } from "react";
import { useTaktStore } from "../store/useTaktStore";

export interface LiveBeatPhaseState {
  barBeat: number; // 0, 1, 2, 3 in sequence
  beatPhase: number; // 0.0 .. < 1.0
  effectiveBpm: number;
}

/**
 * Computes smooth 60fps beat phase and 4-beat bar position from the store's
 * monotonic beat clock anchor without relying on slow IPC snapshot polls.
 */
export function useLiveBeatPhase(): LiveBeatPhaseState {
  const liveBpm = useTaktStore((s) => s.liveBpm);
  const speedMultiplier = useTaktStore((s) => s.speedMultiplier);
  const speedFrozen = useTaktStore((s) => s.speedFrozen);
  const beatAnchorValue = useTaktStore((s) => s.beatAnchorValue);
  const beatAnchorPerfMs = useTaktStore((s) => s.beatAnchorPerfMs);

  const computeNow = (): LiveBeatPhaseState => {
    const effBpm = speedFrozen ? 0 : liveBpm * Math.max(0, speedMultiplier);
    const nowMs =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const dtSec = Math.max(0, (nowMs - beatAnchorPerfMs) / 1000);
    const beat = beatAnchorValue + dtSec * (effBpm / 60);
    const beatIdx = Math.floor(beat);
    const barBeat = ((beatIdx % 4) + 4) % 4;
    const beatPhase = ((beat % 1) + 1) % 1;
    return { barBeat, beatPhase, effectiveBpm: effBpm };
  };

  const [state, setState] = useState<LiveBeatPhaseState>(computeNow);

  useEffect(() => {
    setState(computeNow());
    if (speedFrozen || typeof requestAnimationFrame === "undefined") {
      return;
    }
    let rafId = 0;
    let active = true;
    const tick = () => {
      if (!active) return;
      setState(computeNow());
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
    };
  }, [liveBpm, speedMultiplier, speedFrozen, beatAnchorValue, beatAnchorPerfMs]);

  return state;
}
