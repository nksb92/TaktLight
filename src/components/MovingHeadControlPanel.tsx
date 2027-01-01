import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  Orbit,
  Plus,
  RotateCcw,
  Settings2,
  Sliders,
  Trash2,
} from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type BeamPaletteDef,
  formatPanTiltDegrees,
  hasMovingHeadCapabilities,
  type LiveBeamOverride,
  type PositionPaletteDef,
  quantizeLinear16Bit,
  sampleMotion2DPreviewPoints,
  sanitizeStageBounds,
  type StageBounds,
} from "../lib/movingHeadLogic";
import { useTaktStore } from "../store/useTaktStore";
import {
  type BeamTraitName,
  ensureSceneBlock,
  readSceneStaticBeam,
  readSceneStaticPosition,
  upsertBeamElementInBlock,
  upsertPositionElementInBlock,
} from "./fx/movingHeadSceneHelpers";
import { HelpLink } from "./HelpLink";
import { MovingHeadCalibrationBar } from "./MovingHeadCalibrationBar";
import { NumericSlider } from "./NumericSlider";
import { StageBoundsOverlayLayer } from "./StageBoundsPad";

const GOBO_SLOTS = [0, 1, 2, 3, 4, 5, 6] as const;
const MOTION_CENTER_THROTTLE_MS = 50;

function slugId(prefix: string, name: string, existing: string[]): string {
  const base = `${prefix}_${name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "preset"}`;
  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

export function MovingHeadControlPanel({
  syncedTarget,
  mode = "live",
}: {
  syncedTarget?: string;
  mode?: "scene" | "live";
} = {}) {
  const showState = useTaktStore((s) => s.showState);
  const fixtureDetailsCache = useTaktStore((s) => s.fixtureDetailsCache);
  const selectedSceneId = useTaktStore((s) => s.selectedSceneId);
  const livePositionOverrides = useTaktStore((s) => s.livePositionOverrides);
  const liveBeamOverrides = useTaktStore((s) => s.liveBeamOverrides);
  const setLivePositionOverride = useTaktStore((s) => s.setLivePositionOverride);
  const clearLivePositionOverride = useTaktStore((s) => s.clearLivePositionOverride);
  const setLiveBeamOverride = useTaktStore((s) => s.setLiveBeamOverride);
  const clearLiveBeamOverride = useTaktStore((s) => s.clearLiveBeamOverride);
  const upsertPositionPalette = useTaktStore((s) => s.upsertPositionPalette);
  const deletePositionPalette = useTaktStore((s) => s.deletePositionPalette);
  const upsertBeamPalette = useTaktStore((s) => s.upsertBeamPalette);
  const deleteBeamPalette = useTaktStore((s) => s.deleteBeamPalette);
  const upsertFxBlock = useTaktStore((s) => s.upsertFxBlock);
  const upsertScene = useTaktStore((s) => s.upsertScene);
  const updateFixtureStageBounds = useTaktStore((s) => s.updateFixtureStageBounds);

  const [target, setTarget] = useState<string>(syncedTarget || "all");
  useEffect(() => {
    if (syncedTarget && syncedTarget.trim()) {
      setTarget(syncedTarget);
    }
  }, [syncedTarget]);
  const [setupOpen, setSetupOpen] = useState<boolean>(false);
  const [calibrating, setCalibrating] = useState<boolean>(false);
  const [calJogPos, setCalJogPos] = useState<{ pan: number; tilt: number }>({
    pan: 0.5,
    tilt: 0.5,
  });
  const [calSymmetricMirror, setCalSymmetricMirror] = useState<boolean>(false);
  const [calMirroredIds, setCalMirroredIds] = useState<string[]>([]);
  const [posName, setPosName] = useState<string>("Center Stage");
  const [beamName, setBeamName] = useState<string>("Sharp Prism");
  const [dragCenterPos, setDragCenterPos] = useState<{
    pan: number;
    tilt: number;
  } | null>(null);

  const padRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<boolean>(false);
  const lastMotionCommitMsRef = useRef<number>(0);
  const pendingMotionPosRef = useRef<{ pan: number; tilt: number } | null>(null);
  const motionThrottleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const activeMotionBinding = useMemo(() => {
    if (!selectedSceneId) return null;
    const scene = showState.scenes.find((s) => s.id === selectedSceneId);
    if (!scene) return null;
    for (const blockId of scene.block_refs) {
      const block = showState.fx_library.find((b) => b.id === blockId);
      if (!block) continue;
      const elementIndex = block.elements.findIndex(
        (el) => el.kind === "motion_2d",
      );
      if (elementIndex >= 0) {
        const element = block.elements[elementIndex];
        if (element.kind === "motion_2d") {
          return { scene, block, elementIndex, element };
        }
      }
    }
    return null;
  }, [selectedSceneId, showState.scenes, showState.fx_library]);

  const editableScene = useMemo(() => {
    if (mode !== "scene") return null;
    const sc =
      (selectedSceneId
        ? showState.scenes.find((s) => s.id === selectedSceneId)
        : undefined) ?? showState.scenes[0];
    if (!sc || sc.timeline_ref) return null;
    return sc;
  }, [mode, selectedSceneId, showState.scenes]);

  const editableSceneBlock = useMemo(() => {
    if (!editableScene) return null;
    const bid = editableScene.block_refs[0];
    return bid
      ? (showState.fx_library.find((b) => b.id === bid) ?? null)
      : null;
  }, [editableScene, showState.fx_library]);

  const positionPalettes = showState.position_palettes ?? [];
  const beamPalettes = showState.beam_palettes ?? [];

  const scenePosState = useMemo(
    () => readSceneStaticPosition(editableSceneBlock, positionPalettes),
    [editableSceneBlock, positionPalettes],
  );
  const sceneBeamState = useMemo(
    () => readSceneStaticBeam(editableSceneBlock, beamPalettes),
    [beamPalettes, editableSceneBlock],
  );

  const targetMovingHeads = useMemo(() => {
    const t = target.trim() || "all";
    const grp = showState.groups.find((g) => g.id === t);
    const candidates =
      t === "all"
        ? showState.patch
        : grp
          ? showState.patch.filter((fx) =>
              grp.targets.some((tok) => tok.trim().split(":")[0] === fx.id),
            )
          : showState.patch.filter((fx) =>
              t
                .split(",")
                .map((s) => s.trim().split(":")[0])
                .includes(fx.id),
            );
    const withPanTilt = candidates.filter(
      (fx) =>
        hasMovingHeadCapabilities(fixtureDetailsCache[fx.profile], fx.mode)
          .hasPanTilt,
    );
    return withPanTilt.length > 0 ? withPanTilt : candidates;
  }, [fixtureDetailsCache, showState.groups, showState.patch, target]);

  const targetMovingHeadKey = targetMovingHeads.map((f) => f.id).join(",");
  useEffect(() => {
    setCalSymmetricMirror(targetMovingHeads.length > 1);
    setCalMirroredIds(
      targetMovingHeads.length > 1
        ? targetMovingHeads.filter((_, i) => i % 2 === 1).map((f) => f.id)
        : [],
    );
  }, [targetMovingHeadKey]);

  const activeStageBounds: StageBounds | null =
    targetMovingHeads.length > 0
      ? sanitizeStageBounds(targetMovingHeads[0].stage_bounds)
      : null;

  const activePos = calibrating
    ? calJogPos
    : activeMotionBinding
      ? (dragCenterPos ?? {
          pan: activeMotionBinding.element.center_pan,
          tilt: activeMotionBinding.element.center_tilt,
        })
      : editableScene
        ? { pan: scenePosState.pan, tilt: scenePosState.tilt }
        : (livePositionOverrides[target] ?? { pan: 0.5, tilt: 0.5 });
  const hasPosOverride = editableScene
    ? scenePosState.hasPosition
    : target in livePositionOverrides;
  const activeBeam: LiveBeamOverride = editableScene
    ? sceneBeamState.beam
    : (liveBeamOverrides[target] ?? {});
  const hasBeamOverride = editableScene
    ? sceneBeamState.hasBeam
    : target in liveBeamOverrides;

  const [panCoarse, panFine] = quantizeLinear16Bit(activePos.pan);
  const [tiltCoarse, tiltFine] = quantizeLinear16Bit(activePos.tilt);

  const commitMotionCenterNow = useCallback(
    (pan: number, tilt: number) => {
      if (!activeMotionBinding) return;
      const freshState = useTaktStore.getState();
      const freshBlock = freshState.showState.fx_library.find(
        (b) => b.id === activeMotionBinding.block.id,
      );
      if (!freshBlock) return;
      const el = freshBlock.elements[activeMotionBinding.elementIndex];
      if (!el || el.kind !== "motion_2d") return;
      const nextElements = freshBlock.elements.map((item, idx) =>
        idx === activeMotionBinding.elementIndex && item.kind === "motion_2d"
          ? { ...item, center_pan: pan, center_tilt: tilt }
          : item,
      );
      void upsertFxBlock({ ...freshBlock, elements: nextElements });
      if (target in freshState.livePositionOverrides) {
        void clearLivePositionOverride(target);
      }
    },
    [activeMotionBinding, clearLivePositionOverride, target, upsertFxBlock],
  );

  const scheduleMotionCenterCommit = useCallback(
    (pan: number, tilt: number, immediate: boolean) => {
      if (immediate) {
        if (motionThrottleTimerRef.current !== null) {
          clearTimeout(motionThrottleTimerRef.current);
          motionThrottleTimerRef.current = null;
        }
        pendingMotionPosRef.current = null;
        lastMotionCommitMsRef.current = Date.now();
        commitMotionCenterNow(pan, tilt);
        return;
      }
      const now = Date.now();
      const elapsed = now - lastMotionCommitMsRef.current;
      if (elapsed >= MOTION_CENTER_THROTTLE_MS) {
        lastMotionCommitMsRef.current = now;
        pendingMotionPosRef.current = null;
        commitMotionCenterNow(pan, tilt);
        return;
      }
      pendingMotionPosRef.current = { pan, tilt };
      if (motionThrottleTimerRef.current === null) {
        motionThrottleTimerRef.current = setTimeout(() => {
          motionThrottleTimerRef.current = null;
          const pending = pendingMotionPosRef.current;
          pendingMotionPosRef.current = null;
          if (pending) {
            lastMotionCommitMsRef.current = Date.now();
            commitMotionCenterNow(pending.pan, pending.tilt);
          }
        }, MOTION_CENTER_THROTTLE_MS - elapsed);
      }
    },
    [commitMotionCenterNow],
  );

  useEffect(() => {
    return () => {
      if (motionThrottleTimerRef.current !== null) {
        clearTimeout(motionThrottleTimerRef.current);
        motionThrottleTimerRef.current = null;
      }
    };
  }, []);

  const commitSceneBlockTransform = useCallback(
    (transform: (block: NonNullable<typeof editableSceneBlock>) => NonNullable<typeof editableSceneBlock>) => {
      if (!editableScene) return false;
      const fresh = useTaktStore.getState();
      const latestScene =
        fresh.showState.scenes.find((s) => s.id === editableScene.id) ??
        editableScene;
      const { block, needsSceneRefLink } = ensureSceneBlock(
        fresh.showState,
        latestScene,
      );
      const nextBlock = transform(block);
      void upsertFxBlock(nextBlock).then(() => {
        if (needsSceneRefLink) {
          void upsertScene({
            ...latestScene,
            block_refs: [nextBlock.id, ...latestScene.block_refs],
          });
        }
      });
      return true;
    },
    [editableScene, upsertFxBlock, upsertScene],
  );

  const applyPosition = useCallback(
    (
      pan: number,
      tilt: number,
      immediate: boolean,
      paletteRef?: string | null,
    ) => {
      const clampedPan = Math.max(0, Math.min(1, pan));
      const clampedTilt = Math.max(0, Math.min(1, tilt));
      if (calibrating) {
        setCalJogPos({ pan: clampedPan, tilt: clampedTilt });
        return;
      }
      if (activeMotionBinding) {
        if (draggingRef.current) {
          setDragCenterPos({ pan: clampedPan, tilt: clampedTilt });
        }
        scheduleMotionCenterCommit(clampedPan, clampedTilt, immediate);
        return;
      }
      if (
        commitSceneBlockTransform((blk) =>
          upsertPositionElementInBlock(blk, {
            pan: clampedPan,
            tilt: clampedTilt,
            paletteRef: paletteRef ?? null,
          }),
        )
      ) {
        return;
      }
      void setLivePositionOverride(target, clampedPan, clampedTilt);
    },
    [
      activeMotionBinding,
      calibrating,
      commitSceneBlockTransform,
      scheduleMotionCenterCommit,
      setLivePositionOverride,
      target,
    ],
  );

  const applyBeamTrait = useCallback(
    (trait: BeamTraitName, value: number) => {
      if (
        commitSceneBlockTransform((blk) =>
          upsertBeamElementInBlock(blk, { kind: "trait", trait, value }),
        )
      ) {
        return;
      }
      void setLiveBeamOverride(target, { [trait]: value });
    },
    [commitSceneBlockTransform, setLiveBeamOverride, target],
  );

  const releasePosition = useCallback(() => {
    if (
      commitSceneBlockTransform((blk) => upsertPositionElementInBlock(blk, null))
    ) {
      return;
    }
    void clearLivePositionOverride(target);
  }, [clearLivePositionOverride, commitSceneBlockTransform, target]);

  const releaseBeam = useCallback(() => {
    if (
      commitSceneBlockTransform((blk) =>
        upsertBeamElementInBlock(blk, { kind: "clear" }),
      )
    ) {
      return;
    }
    void clearLiveBeamOverride(target);
  }, [clearLiveBeamOverride, commitSceneBlockTransform, target]);

  const previewPath = useMemo(() => {
    if (!activeMotionBinding) return null;
    const el = activeMotionBinding.element;
    const pts = sampleMotion2DPreviewPoints(
      el.shape,
      activePos.pan,
      activePos.tilt,
      el.pan_amplitude,
      el.tilt_amplitude,
      48,
      el.lissajous_ratio_x ?? 2,
      el.lissajous_ratio_y ?? 3,
      el.lissajous_phase_deg ?? 90,
    );
    return pts
      .map(
        ([px, py], idx) =>
          `${idx === 0 ? "M" : "L"} ${(px * 1000).toFixed(1)} ${((1 - py) * 1000).toFixed(1)}`,
      )
      .join(" ");
  }, [activeMotionBinding, activePos.pan, activePos.tilt]);

  const updateXyFromClient = (
    clientX: number,
    clientY: number,
    immediate: boolean,
  ) => {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : 100;
    const h = rect.height > 0 ? rect.height : 100;
    const pan = Math.max(0, Math.min(1, (clientX - rect.left) / w));
    const tilt = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / h));
    applyPosition(pan, tilt, immediate);
  };

  const handlePadPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    if (typeof e.currentTarget.setPointerCapture === "function") {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // jsdom fallback
      }
    }
    updateXyFromClient(e.clientX, e.clientY, true);
  };

  const handlePadPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateXyFromClient(e.clientX, e.clientY, false);
  };

  const handlePadPointerUp = () => {
    draggingRef.current = false;
    if (pendingMotionPosRef.current) {
      const pending = pendingMotionPosRef.current;
      scheduleMotionCenterCommit(pending.pan, pending.tilt, true);
    }
    setDragCenterPos(null);
  };

  const handlePadKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    let nextPan = activePos.pan;
    let nextTilt = activePos.tilt;
    if (e.key === "ArrowLeft") nextPan -= step;
    else if (e.key === "ArrowRight") nextPan += step;
    else if (e.key === "ArrowUp") nextTilt += step;
    else if (e.key === "ArrowDown") nextTilt -= step;
    else return;
    e.preventDefault();
    applyPosition(nextPan, nextTilt, true);
  };

  const handleSavePositionPalette = () => {
    const label = posName.trim() || `Pos ${positionPalettes.length + 1}`;
    const pal: PositionPaletteDef = {
      id: slugId(
        "pos",
        label,
        positionPalettes.map((p) => p.id),
      ),
      name: label,
      pan: activePos.pan,
      tilt: activePos.tilt,
    };
    void upsertPositionPalette(pal);
  };

  const handleSaveBeamPalette = () => {
    const label = beamName.trim() || `Beam ${beamPalettes.length + 1}`;
    const pal: BeamPaletteDef = {
      id: slugId(
        "beam",
        label,
        beamPalettes.map((p) => p.id),
      ),
      name: label,
      zoom: activeBeam.zoom ?? 0.5,
      focus: activeBeam.focus ?? 0.5,
      iris: activeBeam.iris ?? 1.0,
      gobo_slot: activeBeam.gobo_slot ?? 0,
      gobo_rotation: activeBeam.gobo_rotation ?? 0,
      prism: activeBeam.prism ?? 0,
      prism_rotation: activeBeam.prism_rotation ?? 0,
      frost: activeBeam.frost ?? 0,
    };
    void upsertBeamPalette(pal);
  };

  const handleRecallBeamPalette = (bp: BeamPaletteDef) => {
    if (
      commitSceneBlockTransform((blk) =>
        upsertBeamElementInBlock(blk, { kind: "palette", paletteId: bp.id }),
      )
    ) {
      return;
    }
    void setLiveBeamOverride(target, {
      zoom: bp.zoom ?? null,
      focus: bp.focus ?? null,
      iris: bp.iris ?? null,
      gobo_slot: bp.gobo_slot ?? null,
      gobo_rotation: bp.gobo_rotation ?? null,
      prism: bp.prism ?? null,
      prism_rotation: bp.prism_rotation ?? null,
      frost: bp.frost ?? null,
    });
  };

  return (
    <div
      data-testid="moving-head-control-panel"
      className="p-3 flex flex-col gap-3 min-w-0"
    >
      {/* Target & Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-steel/60">
        <div className="flex items-center gap-1.5 min-w-0">
          <Crosshair className="w-3.5 h-3.5 text-ember shrink-0" />
          <span className="font-sans text-xs font-semibold text-frost truncate">
            Moving Heads
          </span>
          <HelpLink topic="movingHeads" />
          <button
            type="button"
            data-testid="mh-jump-motion-2d-btn"
            onClick={() => {
              useTaktStore.getState().setStudioLayout({ showInspector: true });
              window.dispatchEvent(new CustomEvent("taktlight:add-motion-2d-fx"));
            }}
            className="h-7 px-2 rounded border border-steel bg-ink hover:border-ember text-mist hover:text-frost font-mono text-[10px] inline-flex items-center justify-center gap-1 shrink-0 transition-colors"
            title={
              activeMotionBinding
                ? "Focus this scene's Motion 2D FX in the right Inspector"
                : "Add a procedural Circle / Figure-8 / Lissajous Motion 2D FX in the main FX Inspector"
            }
          >
            <Orbit className="w-3 h-3 text-ember" />
            <span>
              {activeMotionBinding ? "Edit Motion 2D FX" : "+ Add Motion 2D FX"}
            </span>
          </button>
        </div>
        {editableScene ? (
          <span
            data-testid="mh-scene-authoring-badge"
            className="h-6 px-2 rounded border border-pine/70 bg-pine/15 font-mono text-[10px] text-frost inline-flex items-center gap-1"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-pine" />
            <span>Scene: {editableScene.name}</span>
          </span>
        ) : (
          <div className="flex items-center gap-1.5 min-w-0">
            <label
              htmlFor="mh-target-select"
              className="font-mono text-[10px] uppercase text-fog shrink-0"
            >
              Target
            </label>
            <select
              id="mh-target-select"
              aria-label="Moving Head Target"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              className="h-7 max-w-[165px] min-w-0 bg-ink border border-steel rounded px-2 font-mono text-xs text-frost focus:outline-none focus:border-ember truncate"
            >
              <option value="all">All Fixtures</option>
              {showState.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  Group: {g.name}
                </option>
              ))}
              {showState.patch.map((fx) => (
                <option key={fx.id} value={fx.id}>
                  {fx.name} (U{fx.universe}.
                  {String(fx.address).padStart(3, "0")})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Vertical Stack — fits cleanly inside Live I/O right sidebar without horizontal overflow */}
      <div className="flex flex-col gap-3 min-w-0">
        {/* Section 1: Interactive 2D XY Pad + Position Palettes */}
        <div className="bg-ink/70 border border-steel rounded-panel p-3 flex flex-col gap-2.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-mono text-[11px] uppercase tracking-wider text-mist font-semibold truncate">
                2D Pan / Tilt XY Pad
              </span>
              {activeMotionBinding && (
                <span
                  data-testid="mh-motion-center-badge"
                  className="h-5 px-1.5 rounded bg-ember/15 border border-ember/50 text-[10px] font-mono text-ember inline-flex items-center justify-center shrink-0"
                >
                  MOTION 2D CENTER
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="mh-center-btn"
                onClick={() => applyPosition(0.5, 0.5, true)}
                className="h-6 px-2 rounded bg-slate border border-steel hover:border-ember text-[10px] font-mono text-mist inline-flex items-center justify-center"
              >
                Center
              </button>
              <button
                type="button"
                data-testid="mh-release-pos-btn"
                disabled={!hasPosOverride}
                onClick={releasePosition}
                className="h-6 px-2 rounded bg-slate border border-steel hover:border-ember text-[10px] font-mono text-fog disabled:opacity-40 inline-flex items-center justify-center gap-1"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                Release
              </button>
            </div>
          </div>

          <MovingHeadCalibrationBar
            fixtures={targetMovingHeads}
            calibrating={calibrating}
            onSetCalibrating={setCalibrating}
            jogPos={calJogPos}
            onSetJogPos={(pan, tilt) => setCalJogPos({ pan, tilt })}
            symmetricMirror={calSymmetricMirror}
            onSetSymmetricMirror={setCalSymmetricMirror}
            mirroredFixtureIds={calMirroredIds}
            onToggleMirroredFixture={(id) =>
              setCalMirroredIds((prev) =>
                prev.includes(id)
                  ? prev.filter((x) => x !== id)
                  : [...prev, id],
              )
            }
          />

          <div
            ref={padRef}
            role="slider"
            tabIndex={0}
            aria-label="Pan Tilt XY Pad"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(activePos.pan * 100)}
            data-testid="moving-head-xy-pad"
            onPointerDown={handlePadPointerDown}
            onPointerMove={handlePadPointerMove}
            onPointerUp={handlePadPointerUp}
            onKeyDown={handlePadKeyDown}
            className={`relative aspect-square w-full max-w-[280px] mx-auto bg-pitch border rounded cursor-crosshair select-none touch-none focus:outline-none focus:border-ember overflow-hidden ${
              calibrating ? "border-ember" : "border-steel"
            }`}
          >
            {activeStageBounds && (
              <StageBoundsOverlayLayer
                bounds={activeStageBounds}
                interactive
                containerRef={padRef}
                onChangeBounds={(next) => {
                  for (const fx of targetMovingHeads) {
                    void updateFixtureStageBounds(fx.id, next, `sb_${fx.id}`);
                  }
                }}
              />
            )}
            <svg
              viewBox="0 0 1000 1000"
              className="absolute inset-0 w-full h-full pointer-events-none"
            >
              {/* High-resolution 10x10 fine grid */}
              {[100, 200, 300, 400, 600, 700, 800, 900].map((v) => (
                <g key={v}>
                  <line x1={v} y1="0" x2={v} y2="1000" stroke="#4A5A6A" strokeOpacity="0.22" strokeWidth="2" />
                  <line x1="0" y1={v} x2="1000" y2={v} stroke="#4A5A6A" strokeOpacity="0.22" strokeWidth="2" />
                </g>
              ))}
              {/* Center axes */}
              <line x1="500" y1="0" x2="500" y2="1000" stroke="#4A5A6A" strokeOpacity="0.55" strokeWidth="3" strokeDasharray="12 12" />
              <line x1="0" y1="500" x2="1000" y2="500" stroke="#4A5A6A" strokeOpacity="0.55" strokeWidth="3" strokeDasharray="12 12" />
              {previewPath && (
                <path
                  data-testid="mh-motion-preview-path"
                  d={previewPath}
                  fill="none"
                  stroke="#2255AA"
                  strokeOpacity="0.85"
                  strokeWidth="6"
                />
              )}
              <line
                x1={activePos.pan * 1000}
                y1="0"
                x2={activePos.pan * 1000}
                y2="1000"
                stroke="#FF5500"
                strokeOpacity="0.6"
                strokeWidth="4"
              />
              <line
                x1="0"
                y1={(1 - activePos.tilt) * 1000}
                x2="1000"
                y2={(1 - activePos.tilt) * 1000}
                stroke="#FF5500"
                strokeOpacity="0.6"
                strokeWidth="4"
              />
              <circle
                cx={activePos.pan * 1000}
                cy={(1 - activePos.tilt) * 1000}
                r="26"
                fill={hasPosOverride || activeMotionBinding ? "#FF5500" : "#8898A8"}
                stroke="#F2F6FB"
                strokeWidth="6"
              />
            </svg>
          </div>

          <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
            <div className="bg-pitch border border-steel/70 rounded px-2 py-1 flex items-center justify-between">
              <span className="text-fog">PAN</span>
              <span data-testid="mh-pan-readout" className="text-frost">
                {formatPanTiltDegrees(activePos.pan, 540)} ({panCoarse}/{panFine})
              </span>
            </div>
            <div className="bg-pitch border border-steel/70 rounded px-2 py-1 flex items-center justify-between">
              <span className="text-fog">TILT</span>
              <span data-testid="mh-tilt-readout" className="text-frost">
                {formatPanTiltDegrees(activePos.tilt, 270)} ({tiltCoarse}/{tiltFine})
              </span>
            </div>
          </div>

          {/* Quick Position Palette Recall */}
          {positionPalettes.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-steel/50">
              {positionPalettes.map((pp) => (
                <button
                  key={pp.id}
                  type="button"
                  data-testid={`pos-palette-${pp.id}`}
                  onClick={() => applyPosition(pp.pan, pp.tilt, true, pp.id)}
                  className="h-6 inline-flex items-center justify-center px-2 rounded bg-slate border border-steel text-[11px] font-mono text-mist hover:text-frost hover:border-ember"
                >
                  {pp.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Section 2: Beam & Optical Traits + Beam Palettes */}
        <div className="bg-ink/70 border border-steel rounded-panel p-3 flex flex-col gap-2 min-w-0">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] uppercase tracking-wider text-mist font-semibold flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-fog" />
              Beam &amp; Optics
            </span>
            <button
              type="button"
              data-testid="mh-release-beam-btn"
              disabled={!hasBeamOverride}
              onClick={releaseBeam}
              className="h-6 px-2 rounded bg-slate border border-steel hover:border-ember text-[10px] font-mono text-fog disabled:opacity-40 inline-flex items-center justify-center gap-1"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              Release
            </button>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            <NumericSlider
              label="Zoom"
              layout="stacked"
              value={activeBeam.zoom ?? 0.5}
              min={0}
              max={1}
              step={0.01}
              defaultValue={0.5}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => applyBeamTrait("zoom", v)}
            />
            <NumericSlider
              label="Focus"
              layout="stacked"
              value={activeBeam.focus ?? 0.5}
              min={0}
              max={1}
              step={0.01}
              defaultValue={0.5}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => applyBeamTrait("focus", v)}
            />
            <NumericSlider
              label="Iris"
              layout="stacked"
              value={activeBeam.iris ?? 1.0}
              min={0}
              max={1}
              step={0.01}
              defaultValue={1.0}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => applyBeamTrait("iris", v)}
            />
            <NumericSlider
              label="Frost"
              layout="stacked"
              value={activeBeam.frost ?? 0}
              min={0}
              max={1}
              step={0.01}
              defaultValue={0}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => applyBeamTrait("frost", v)}
            />
            <NumericSlider
              label="Prism"
              layout="stacked"
              value={activeBeam.prism ?? 0}
              min={0}
              max={1}
              step={0.01}
              defaultValue={0}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => applyBeamTrait("prism", v)}
            />
            <NumericSlider
              label="Prism Rot"
              layout="stacked"
              value={activeBeam.prism_rotation ?? 0}
              min={-1}
              max={1}
              step={0.05}
              defaultValue={0}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => applyBeamTrait("prism_rotation", v)}
            />
            <NumericSlider
              label="Gobo Rot"
              layout="stacked"
              value={activeBeam.gobo_rotation ?? 0}
              min={-1}
              max={1}
              step={0.05}
              defaultValue={0}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => applyBeamTrait("gobo_rotation", v)}
            />
          </div>

          {/* Gobo Slot Selector */}
          <div className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase text-fog">
              Gobo Wheel Slot
            </span>
            <div className="flex flex-wrap gap-1">
              {GOBO_SLOTS.map((slot) => {
                const selected = (activeBeam.gobo_slot ?? 0) === slot;
                return (
                  <button
                    key={slot}
                    type="button"
                    data-testid={`mh-gobo-slot-${slot}`}
                    onClick={() => applyBeamTrait("gobo_slot", slot)}
                    className={`h-6 inline-flex items-center justify-center px-2 rounded font-mono text-[11px] border ${
                      selected
                        ? "bg-ember/25 border-ember text-frost font-semibold"
                        : "bg-pitch border-steel text-fog hover:text-mist"
                    }`}
                  >
                    {slot === 0 ? "Open" : `G${slot}`}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Beam Palette Recall */}
          {beamPalettes.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1.5 border-t border-steel/50">
              {beamPalettes.map((bp) => (
                <button
                  key={bp.id}
                  type="button"
                  data-testid={`beam-palette-${bp.id}`}
                  onClick={() => handleRecallBeamPalette(bp)}
                  className="h-6 inline-flex items-center justify-center px-2 rounded bg-slate border border-steel text-[11px] font-mono text-mist hover:text-frost hover:border-ember"
                >
                  {bp.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Collapsible Preset Authoring Drawer */}
        <div className="bg-ink/50 border border-steel/70 rounded-panel overflow-hidden">
          <button
            type="button"
            data-testid="mh-setup-toggle-btn"
            aria-expanded={setupOpen}
            onClick={() => setSetupOpen((v) => !v)}
            className="w-full h-8 flex items-center justify-between px-3 font-mono text-[11px] uppercase tracking-wider text-fog hover:text-frost hover:bg-slate/40 transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <Settings2 className="w-3.5 h-3.5" />
              Preset Authoring
            </span>
            {setupOpen ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>

          {setupOpen && (
            <div className="p-3 pt-1 flex flex-col gap-3 border-t border-steel/50">
              {/* Save / Manage Position Palettes */}
              <div className="flex flex-col gap-1.5">
                <span className="font-mono text-[10px] uppercase text-fog">
                  Save Current Position Palette
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    aria-label="Position Palette Name"
                    value={posName}
                    onChange={(e) => setPosName(e.target.value)}
                    placeholder="Position name"
                    className="flex-1 min-w-0 h-7 bg-pitch border border-steel rounded px-2 text-xs font-sans text-frost focus:outline-none focus:border-ember"
                  />
                  <button
                    type="button"
                    data-testid="mh-save-pos-palette-btn"
                    onClick={handleSavePositionPalette}
                    className="h-7 px-2.5 rounded bg-ember hover:bg-burnt text-frost font-mono text-[11px] inline-flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    Save
                  </button>
                </div>
                {positionPalettes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {positionPalettes.map((pp) => (
                      <div
                        key={pp.id}
                        className="flex items-center rounded bg-slate border border-steel overflow-hidden"
                      >
                        <span className="px-2 py-0.5 text-[10px] font-mono text-mist">
                          {pp.name}
                        </span>
                        <button
                          type="button"
                          aria-label={`Delete position palette ${pp.name}`}
                          onClick={() => void deletePositionPalette(pp.id)}
                          className="px-1 py-0.5 text-fog hover:text-signal border-l border-steel/60"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Save / Manage Beam Palettes */}
              <div className="flex flex-col gap-1.5 pt-2 border-t border-steel/50">
                <span className="font-mono text-[10px] uppercase text-fog">
                  Save Current Beam Palette
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    aria-label="Beam Palette Name"
                    value={beamName}
                    onChange={(e) => setBeamName(e.target.value)}
                    placeholder="Beam preset name"
                    className="flex-1 min-w-0 h-7 bg-pitch border border-steel rounded px-2 text-xs font-sans text-frost focus:outline-none focus:border-ember"
                  />
                  <button
                    type="button"
                    data-testid="mh-save-beam-palette-btn"
                    onClick={handleSaveBeamPalette}
                    className="h-7 px-2.5 rounded bg-ink border border-steel hover:border-ember text-frost font-mono text-[11px] inline-flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    Save
                  </button>
                </div>
                {beamPalettes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {beamPalettes.map((bp) => (
                      <div
                        key={bp.id}
                        className="flex items-center rounded bg-slate border border-steel overflow-hidden"
                      >
                        <span className="px-2 py-0.5 text-[10px] font-mono text-mist">
                          {bp.name}
                        </span>
                        <button
                          type="button"
                          aria-label={`Delete beam palette ${bp.name}`}
                          onClick={() => void deleteBeamPalette(bp.id)}
                          className="px-1 py-0.5 text-fog hover:text-signal border-l border-steel/60"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
