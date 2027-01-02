import { Crosshair, Orbit } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type BeamPaletteDef,
  evaluatePositionForFixture,
  hasMovingHeadCapabilities,
  type LiveBeamOverride,
  type PositionFixtureOverride,
  type PositionPaletteDef,
  resolveTargetGoboWheel,
  sampleMotion2DPreviewPoints,
  sanitizeStageBounds,
  type StageBounds,
} from "../lib/movingHeadLogic";
import { computeOrderU } from "../lib/patchLogic";
import { useTaktStore } from "../store/useTaktStore";
import {
  type BeamTraitName,
  ensureSceneBlock,
  readSceneStaticBeam,
  readSceneStaticPosition,
  upsertBeamElementInBlock,
  upsertPositionElementInBlock,
} from "./fx/movingHeadSceneHelpers";
import {
  MovingHeadPaletteMenu,
  type MovingHeadPaletteMenuState,
  MovingHeadPresetAuthoringDrawer,
} from "./fx/MovingHeadPaletteMenu";
import { HelpLink } from "./HelpLink";
import { MovingHeadAimingPadSection } from "./MovingHeadAimingPadSection";
import { MovingHeadBeamSection } from "./MovingHeadBeamSection";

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
  const setAimHighlight = useTaktStore((s) => s.setAimHighlight);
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
  const [highlightActive, setHighlightActive] = useState<boolean>(false);
  const [focusedHeadIndex, setFocusedHeadIndex] = useState<number>(0);
  const [draftOverrides, setDraftOverrides] = useState<
    Record<string, PositionFixtureOverride>
  >({});
  const [selectedPosPaletteId, setSelectedPosPaletteId] = useState<
    string | null
  >(null);
  const [selectedBeamPaletteId, setSelectedBeamPaletteId] = useState<
    string | null
  >(null);
  const [posName, setPosName] = useState<string>("Center Stage");
  const [beamName, setBeamName] = useState<string>("Sharp Prism");
  const [paletteCtxMenu, setPaletteCtxMenu] =
    useState<MovingHeadPaletteMenuState | null>(null);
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

  const effectiveTarget = editableScene
    ? (editableScene.target_group?.trim() || "all")
    : target;

  const targetGroupDef = useMemo(
    () => showState.groups.find((g) => g.id === effectiveTarget.trim()) ?? null,
    [effectiveTarget, showState.groups],
  );

  const targetMovingHeads = useMemo(() => {
    const t = effectiveTarget.trim() || "all";
    const candidates =
      t === "all" || t === "*"
        ? showState.patch
        : targetGroupDef
          ? targetGroupDef.targets
              .map((tok) =>
                showState.patch.find(
                  (fx) => fx.id === tok.trim().split(":")[0],
                ),
              )
              .filter((fx): fx is NonNullable<typeof fx> => Boolean(fx))
              .filter(
                (fx, idx, arr) => arr.findIndex((x) => x.id === fx.id) === idx,
              )
          : t
              .split(",")
              .map((s) =>
                showState.patch.find((fx) => fx.id === s.trim().split(":")[0]),
              )
              .filter((fx): fx is NonNullable<typeof fx> => Boolean(fx))
              .filter(
                (fx, idx, arr) => arr.findIndex((x) => x.id === fx.id) === idx,
              );
    const withPanTilt = candidates.filter(
      (fx) =>
        hasMovingHeadCapabilities(fixtureDetailsCache[fx.profile], fx.mode)
          .hasPanTilt,
    );
    return withPanTilt.length > 0 ? withPanTilt : candidates;
  }, [
    effectiveTarget,
    fixtureDetailsCache,
    showState.patch,
    targetGroupDef,
  ]);

  const targetMovingHeadKey = targetMovingHeads.map((f) => f.id).join(",");
  useEffect(() => {
    setCalSymmetricMirror(targetMovingHeads.length > 1);
    setCalMirroredIds(
      targetMovingHeads.length > 1
        ? targetMovingHeads.filter((_, i) => i % 2 === 1).map((f) => f.id)
        : [],
    );
    setFocusedHeadIndex(0);
  }, [targetMovingHeadKey]);

  const safeFocusedIndex =
    targetMovingHeads.length > 0
      ? Math.min(focusedHeadIndex, targetMovingHeads.length - 1)
      : 0;
  const focusedFixture = targetMovingHeads[safeFocusedIndex] ?? null;

  // Non-destructive Highlight sync & automatic cleanup on toggle off / calibration / unmount
  useEffect(() => {
    if (highlightActive && !calibrating && focusedFixture) {
      void setAimHighlight({
        focused_fixture_id: focusedFixture.id,
        group_fixture_ids: targetMovingHeads.map((f) => f.id),
        dim_others: targetMovingHeads.length > 1,
      });
    } else {
      void setAimHighlight(null);
    }
  }, [
    calibrating,
    focusedFixture?.id,
    highlightActive,
    setAimHighlight,
    targetMovingHeadKey,
  ]);

  useEffect(() => {
    return () => {
      void useTaktStore.getState().setAimHighlight(null);
    };
  }, []);

  const activeStageBounds: StageBounds | null = focusedFixture
    ? sanitizeStageBounds(focusedFixture.stage_bounds)
    : null;

  const liveOv = livePositionOverrides[target];
  const basePan = editableScene ? scenePosState.pan : (liveOv?.pan ?? 0.5);
  const baseTilt = editableScene ? scenePosState.tilt : (liveOv?.tilt ?? 0.5);
  const activePanFan = editableScene
    ? scenePosState.panFan
    : (liveOv?.pan_fan ?? 0);
  const activeTiltFan = editableScene
    ? scenePosState.tiltFan
    : (liveOv?.tilt_fan ?? 0);
  const activeFixtureOverrides: Record<string, PositionFixtureOverride> =
    editableScene
      ? { ...scenePosState.fixtureOverrides, ...draftOverrides }
      : (liveOv?.fixture_overrides ?? draftOverrides);

  const focusedHeadU = useMemo(() => {
    const n = targetMovingHeads.length;
    if (n <= 1) return 0;
    return computeOrderU(
      targetGroupDef?.order ?? "linear",
      safeFocusedIndex,
      n,
    );
  }, [safeFocusedIndex, targetGroupDef?.order, targetMovingHeads.length]);

  const focusedEvaluatedPos = useMemo(() => {
    const [p, t] = evaluatePositionForFixture(
      {
        pan: basePan,
        tilt: baseTilt,
        pan_fan: activePanFan,
        tilt_fan: activeTiltFan,
        fixture_overrides: activeFixtureOverrides,
      },
      focusedFixture?.id,
      focusedHeadU,
    );
    return { pan: p, tilt: t };
  }, [
    activeFixtureOverrides,
    activePanFan,
    activeTiltFan,
    basePan,
    baseTilt,
    focusedFixture?.id,
    focusedHeadU,
  ]);

  const isAimingSingleHead =
    highlightActive && !calibrating && !activeMotionBinding && Boolean(focusedFixture);

  const activePos = calibrating
    ? calJogPos
    : activeMotionBinding
      ? (dragCenterPos ?? {
          pan: activeMotionBinding.element.center_pan,
          tilt: activeMotionBinding.element.center_tilt,
        })
      : isAimingSingleHead
        ? focusedEvaluatedPos
        : { pan: basePan, tilt: baseTilt };

  const hasPosOverride = editableScene
    ? scenePosState.hasPosition
    : target in livePositionOverrides;
  const activeBeam: LiveBeamOverride = editableScene
    ? sceneBeamState.beam
    : (liveBeamOverrides[target] ?? {});
  const hasBeamOverride = editableScene
    ? sceneBeamState.hasBeam
    : target in liveBeamOverrides;

  const activeSelectedPosPalette = useMemo(() => {
    const effectiveId =
      selectedPosPaletteId ?? (editableScene ? scenePosState.paletteRef : null);
    return effectiveId
      ? (positionPalettes.find((p) => p.id === effectiveId) ?? null)
      : null;
  }, [editableScene, positionPalettes, scenePosState.paletteRef, selectedPosPaletteId]);

  const activeSelectedBeamPalette = useMemo(
    () =>
      selectedBeamPaletteId
        ? (beamPalettes.find((b) => b.id === selectedBeamPaletteId) ?? null)
        : null,
    [beamPalettes, selectedBeamPaletteId],
  );

  const goboWheelInfo = useMemo(
    () =>
      resolveTargetGoboWheel({
        patch: showState.patch,
        groups: showState.groups,
        target: effectiveTarget,
        fixtureDetailsCache,
      }),
    [effectiveTarget, fixtureDetailsCache, showState.groups, showState.patch],
  );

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
    (
      transform: (
        block: NonNullable<typeof editableSceneBlock>,
      ) => NonNullable<typeof editableSceneBlock>,
    ) => {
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
      options?: {
        paletteRef?: string | null;
        panFan?: number;
        tiltFan?: number;
        fixtureOverrides?: Record<string, PositionFixtureOverride>;
        bypassSingleAim?: boolean;
      },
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
        isAimingSingleHead &&
        !options?.bypassSingleAim &&
        focusedFixture &&
        targetMovingHeads.length > 1
      ) {
        const nextOv = {
          ...activeFixtureOverrides,
          [focusedFixture.id]: { pan: clampedPan, tilt: clampedTilt },
        };
        setDraftOverrides(nextOv);
        if (!editableScene) {
          void setLivePositionOverride(target, basePan, baseTilt, {
            pan_fan: activePanFan,
            tilt_fan: activeTiltFan,
            fixture_overrides: nextOv,
          });
        }
        return;
      }
      const nextPanFan = options?.panFan ?? activePanFan;
      const nextTiltFan = options?.tiltFan ?? activeTiltFan;
      const nextOv = options?.fixtureOverrides ?? activeFixtureOverrides;
      if (
        commitSceneBlockTransform((blk) =>
          upsertPositionElementInBlock(blk, {
            pan: clampedPan,
            tilt: clampedTilt,
            panFan: nextPanFan,
            tiltFan: nextTiltFan,
            paletteRef: options?.paletteRef ?? null,
          }),
        )
      ) {
        return;
      }
      void setLivePositionOverride(target, clampedPan, clampedTilt, {
        pan_fan: nextPanFan,
        tilt_fan: nextTiltFan,
        fixture_overrides: nextOv,
      });
    },
    [
      activeFixtureOverrides,
      activeMotionBinding,
      activePanFan,
      activeTiltFan,
      basePan,
      baseTilt,
      calibrating,
      commitSceneBlockTransform,
      editableScene,
      focusedFixture,
      isAimingSingleHead,
      scheduleMotionCenterCommit,
      setLivePositionOverride,
      target,
      targetMovingHeads.length,
    ],
  );

  const handleFanChange = useCallback(
    (axis: "pan" | "tilt", val: number) => {
      const clamped = Math.max(-1, Math.min(1, val));
      const nextPanFan = axis === "pan" ? clamped : activePanFan;
      const nextTiltFan = axis === "tilt" ? clamped : activeTiltFan;
      applyPosition(basePan, baseTilt, true, {
        panFan: nextPanFan,
        tiltFan: nextTiltFan,
        paletteRef: null,
        bypassSingleAim: true,
      });
    },
    [activePanFan, activeTiltFan, applyPosition, basePan, baseTilt],
  );

  const handleRecallPositionPalette = useCallback(
    (pp: PositionPaletteDef) => {
      setSelectedPosPaletteId(pp.id);
      setPosName(pp.name);
      setDraftOverrides(pp.fixture_overrides ?? {});
      applyPosition(pp.pan, pp.tilt, true, {
        paletteRef: pp.id,
        panFan: pp.pan_fan ?? 0,
        tiltFan: pp.tilt_fan ?? 0,
        fixtureOverrides: pp.fixture_overrides ?? {},
        bypassSingleAim: true,
      });
    },
    [applyPosition],
  );

  const handleUpdatePositionPalette = useCallback(
    (pp: PositionPaletteDef) => {
      const updated: PositionPaletteDef = {
        ...pp,
        pan: basePan,
        tilt: baseTilt,
        ...(Math.abs(activePanFan) > 1e-6 ? { pan_fan: activePanFan } : { pan_fan: 0 }),
        ...(Math.abs(activeTiltFan) > 1e-6 ? { tilt_fan: activeTiltFan } : { tilt_fan: 0 }),
        fixture_overrides: activeFixtureOverrides,
      };
      void upsertPositionPalette(updated);
    },
    [activeFixtureOverrides, activePanFan, activeTiltFan, basePan, baseTilt, upsertPositionPalette],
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
    setDraftOverrides({});
    setSelectedPosPaletteId(null);
    if (
      commitSceneBlockTransform((blk) => upsertPositionElementInBlock(blk, null))
    ) {
      return;
    }
    void clearLivePositionOverride(target);
  }, [clearLivePositionOverride, commitSceneBlockTransform, target]);

  const releaseBeam = useCallback(() => {
    setSelectedBeamPaletteId(null);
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

  const fixturePadDots = useMemo(() => {
    if (calibrating || activeMotionBinding || targetMovingHeads.length <= 1) {
      return [];
    }
    const hasFanOrOverrides =
      Math.abs(activePanFan) > 1e-6 ||
      Math.abs(activeTiltFan) > 1e-6 ||
      Object.keys(activeFixtureOverrides).length > 0 ||
      highlightActive;
    if (!hasFanOrOverrides) return [];
    const rule = targetGroupDef?.order ?? "linear";
    return targetMovingHeads.map((fx, idx) => {
      const u = computeOrderU(rule, idx, targetMovingHeads.length);
      const [p, t] = evaluatePositionForFixture(
        {
          pan: basePan,
          tilt: baseTilt,
          pan_fan: activePanFan,
          tilt_fan: activeTiltFan,
          fixture_overrides: activeFixtureOverrides,
        },
        fx.id,
        u,
      );
      return {
        id: fx.id,
        pan: p,
        tilt: t,
        focused: highlightActive && idx === safeFocusedIndex,
      };
    });
  }, [
    activeFixtureOverrides,
    activeMotionBinding,
    activePanFan,
    activeTiltFan,
    basePan,
    baseTilt,
    calibrating,
    highlightActive,
    safeFocusedIndex,
    targetGroupDef?.order,
    targetMovingHeads,
  ]);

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
    if (e.button === 2) return;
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
    const id = slugId(
      "pos",
      label,
      positionPalettes.map((p) => p.id),
    );
    const pal: PositionPaletteDef = {
      id,
      name: label,
      pan: basePan,
      tilt: baseTilt,
      ...(Math.abs(activePanFan) > 1e-6 ? { pan_fan: activePanFan } : {}),
      ...(Math.abs(activeTiltFan) > 1e-6 ? { tilt_fan: activeTiltFan } : {}),
      ...(Object.keys(activeFixtureOverrides).length > 0
        ? { fixture_overrides: activeFixtureOverrides }
        : {}),
    };
    setSelectedPosPaletteId(id);
    void upsertPositionPalette(pal);
  };

  const handleSaveBeamPalette = () => {
    const label = beamName.trim() || `Beam ${beamPalettes.length + 1}`;
    const id = slugId(
      "beam",
      label,
      beamPalettes.map((p) => p.id),
    );
    const pal: BeamPaletteDef = {
      id,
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
    setSelectedBeamPaletteId(id);
    void upsertBeamPalette(pal);
  };

  const handleUpdateBeamPalette = useCallback(
    (bp: BeamPaletteDef) => {
      void upsertBeamPalette({
        ...bp,
        gobo_slot: activeBeam.gobo_slot ?? null,
        gobo_rotation: activeBeam.gobo_rotation ?? null,
        zoom: activeBeam.zoom ?? null,
        focus: activeBeam.focus ?? null,
        iris: activeBeam.iris ?? null,
        prism: activeBeam.prism ?? null,
        prism_rotation: activeBeam.prism_rotation ?? null,
        frost: activeBeam.frost ?? null,
      });
    },
    [activeBeam, upsertBeamPalette],
  );

  const handleRecallBeamPalette = (bp: BeamPaletteDef) => {
    setSelectedBeamPaletteId(bp.id);
    setBeamName(bp.name);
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

  const overrideCount = Object.keys(activeFixtureOverrides).length;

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
            className="h-6 px-2 rounded border border-steel bg-slate font-mono text-[10px] text-frost inline-flex items-center justify-center gap-1"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-ember" />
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
              className="h-7 max-w-[165px] min-w-0 bg-ink border border-steel rounded px-2 font-mono text-xs text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember truncate"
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

      <div className="flex flex-col gap-3 min-w-0">
        <MovingHeadAimingPadSection
          padRef={padRef}
          targetMovingHeads={targetMovingHeads}
          focusedFixture={focusedFixture}
          safeFocusedIndex={safeFocusedIndex}
          activePos={activePos}
          activePanFan={activePanFan}
          activeTiltFan={activeTiltFan}
          overrideCount={overrideCount}
          hasPosOverride={hasPosOverride}
          hasMotionBinding={Boolean(activeMotionBinding)}
          previewPath={previewPath}
          fixturePadDots={fixturePadDots}
          activeStageBounds={activeStageBounds}
          calibrating={calibrating}
          onSetCalibrating={setCalibrating}
          calJogPos={calJogPos}
          onSetCalJogPos={(pan, tilt) => setCalJogPos({ pan, tilt })}
          calSymmetricMirror={calSymmetricMirror}
          onSetCalSymmetricMirror={setCalSymmetricMirror}
          calMirroredIds={calMirroredIds}
          onToggleCalMirroredId={(id) =>
            setCalMirroredIds((prev) =>
              prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
            )
          }
          highlightActive={highlightActive}
          onSetHighlightActive={setHighlightActive}
          onStepFocusedHead={(delta) =>
            setFocusedHeadIndex(
              (prev) =>
                (prev + delta + targetMovingHeads.length) %
                targetMovingHeads.length,
            )
          }
          onResetFixtureOverrides={() => {
            setDraftOverrides({});
            if (!editableScene) {
              void setLivePositionOverride(target, basePan, baseTilt, {
                pan_fan: activePanFan,
                tilt_fan: activeTiltFan,
                fixture_overrides: {},
              });
            }
          }}
          onChangeBounds={(next) => {
            const targets =
              isAimingSingleHead && focusedFixture
                ? [focusedFixture]
                : targetMovingHeads;
            for (const fx of targets) {
              void updateFixtureStageBounds(fx.id, next, `sb_${fx.id}`);
            }
          }}
          onPadPointerDown={handlePadPointerDown}
          onPadPointerMove={handlePadPointerMove}
          onPadPointerUp={handlePadPointerUp}
          onPadKeyDown={handlePadKeyDown}
          onCenter={() => applyPosition(0.5, 0.5, true)}
          onReleasePosition={releasePosition}
          onFanChange={handleFanChange}
          positionPalettes={positionPalettes}
          selectedPosPalette={activeSelectedPosPalette}
          onRecallPositionPalette={handleRecallPositionPalette}
          onUpdatePositionPalette={handleUpdatePositionPalette}
          onPositionPaletteContextMenu={(pp, e) => {
            e.preventDefault();
            e.stopPropagation();
            setPaletteCtxMenu({
              kind: "position",
              palette: pp,
              x: e.clientX,
              y: e.clientY,
            });
          }}
        />

        <MovingHeadBeamSection
          activeBeam={activeBeam}
          hasBeamOverride={hasBeamOverride}
          goboWheelInfo={goboWheelInfo}
          beamPalettes={beamPalettes}
          selectedBeamPaletteId={selectedBeamPaletteId}
          onApplyBeamTrait={applyBeamTrait}
          onReleaseBeam={releaseBeam}
          onRecallBeamPalette={handleRecallBeamPalette}
          onUpdateBeamPalette={handleUpdateBeamPalette}
          onBeamPaletteContextMenu={(bp, e) => {
            e.preventDefault();
            e.stopPropagation();
            setPaletteCtxMenu({
              kind: "beam",
              palette: bp,
              x: e.clientX,
              y: e.clientY,
            });
          }}
        />

        <MovingHeadPresetAuthoringDrawer
          setupOpen={setupOpen}
          onToggleSetup={() => setSetupOpen((v) => !v)}
          posName={posName}
          onPosNameChange={setPosName}
          onSavePositionPalette={handleSavePositionPalette}
          selectedPosPalette={activeSelectedPosPalette}
          onUpdatePositionPalette={handleUpdatePositionPalette}
          beamName={beamName}
          onBeamNameChange={setBeamName}
          onSaveBeamPalette={handleSaveBeamPalette}
          selectedBeamPalette={activeSelectedBeamPalette}
          onUpdateBeamPalette={handleUpdateBeamPalette}
        />
      </div>

      <MovingHeadPaletteMenu
        menu={paletteCtxMenu}
        onClose={() => setPaletteCtxMenu(null)}
        onApplyPosition={handleRecallPositionPalette}
        onUpdatePositionFromCurrent={handleUpdatePositionPalette}
        onDeletePosition={(id) => {
          if (selectedPosPaletteId === id) setSelectedPosPaletteId(null);
          void deletePositionPalette(id);
        }}
        onApplyBeam={handleRecallBeamPalette}
        onUpdateBeamFromCurrent={handleUpdateBeamPalette}
        onDeleteBeam={(id) => {
          if (selectedBeamPaletteId === id) setSelectedBeamPaletteId(null);
          void deleteBeamPalette(id);
        }}
      />
    </div>
  );
}
