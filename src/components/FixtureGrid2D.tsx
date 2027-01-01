import { ScrollArea } from "./ui";
import {
  Crosshair,
  LayoutGrid,
  Magnet,
  Maximize2,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Sun,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  computeTargetGizmoBounds,
  DEFAULT_COLOR_PALETTES,
  evaluateSpatialShader2DPhase,
  getPaletteColors,
  linearRgbToSrgbHex,
  resolveGizmoHalfExtents,
  sampleOklabStopsLinear,
} from "../lib/mixerLogic";
import {
  computeOrderU,
  expandTargetRange,
  type GridPos,
  type OrderRuleStr,
} from "../lib/patchLogic";
import {
  computeQuickArrangePositions,
  type QuickArrangePreset,
} from "../lib/patchSheetLogic";
import { registerCanvasGeometry } from "../lib/testBridge";
import { type CellSelectionPattern, useTaktStore } from "../store/useTaktStore";
import { HelpTooltip } from "./HelpTooltip";

const CANVAS_WIDTH = 840;
const CANVAS_HEIGHT = 480;
const VIEW_FIT = 0.84;
const ROTATION_HANDLE_NORM_RADIUS = 0.115;

function getFixtureRotationHandleRadius(
  fxId: string,
  pos: GridPos,
  compiledCells: Array<{ fixture_id: string; canvas_xy: [number, number] }>,
  basePos?: GridPos,
): number {
  const refPos = basePos ?? pos;
  let maxDist = 0;
  for (const cell of compiledCells) {
    if (cell.fixture_id !== fxId) continue;
    const d = Math.hypot(
      cell.canvas_xy[0] - refPos.x,
      cell.canvas_xy[1] - refPos.y,
    );
    if (d > maxDist) maxDist = d;
  }
  if (maxDist <= 0.001) {
    return ROTATION_HANDLE_NORM_RADIUS;
  }
  return Math.max(ROTATION_HANDLE_NORM_RADIUS, maxDist + 0.055);
}

const GRID_SNAP_PRESETS: Array<{ value: number; label: string }> = [
  { value: 0.01, label: "1% (Fine)" },
  { value: 0.025, label: "2.5%" },
  { value: 0.05, label: "5%" },
  { value: 0.1, label: "10%" },
  { value: 0.2, label: "20% (Coarse)" },
];

/**
 * Compute the rendered bitmap rectangle inside an `object-contain` canvas so
 * pointer coordinates and geometry exports match the visible pixels.
 */
function getCanvasContentRect(canvas: HTMLCanvasElement): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }
  const scale = Math.min(rect.width / CANVAS_WIDTH, rect.height / CANVAS_HEIGHT);
  const width = CANVAS_WIDTH * scale;
  const height = CANVAS_HEIGHT * scale;
  return {
    left: rect.left + (rect.width - width) * 0.5,
    top: rect.top + (rect.height - height) * 0.5,
    width,
    height,
  };
}

const PATTERN_FILTERS: Array<{
  pattern: CellSelectionPattern;
  label: string;
}> = [
  { pattern: "all", label: "All" },
  { pattern: "1/2", label: "1/2" },
  { pattern: "1/3", label: "1/3" },
  { pattern: "1/4", label: "1/4" },
  { pattern: "invert", label: "Invert" },
  { pattern: "shift_left", label: "Shift ◂" },
  { pattern: "shift_right", label: "Shift ▸" },
];

export function FixtureGrid2D({
  hideUndoRedo = false,
  compact: _compact = false,
}: {
  hideUndoRedo?: boolean;
  compact?: boolean;
}) {
  const showState = useTaktStore((s) => s.showState);
  const compiledCells = useTaktStore((s) => s.compiledCells);
  const fixtureDetailsCache = useTaktStore((s) => s.fixtureDetailsCache);
  const selectedFixtureInstanceId = useTaktStore(
    (s) => s.selectedFixtureInstanceId,
  );
  const selectedFixtureIds = useTaktStore((s) => s.selectedFixtureIds);
  const selectedSceneId = useTaktStore((s) => s.selectedSceneId);
  const selectedCellIndices = useTaktStore((s) => s.selectedCellIndices);
  const activeGroupFilterId = useTaktStore((s) => s.activeGroupFilterId);
  const setActiveGroupFilterId = useTaktStore((s) => s.setActiveGroupFilterId);
  const studioBlindMode = useTaktStore((s) => s.studioBlindMode);
  const canvasOrderRule = useTaktStore((s) => s.canvasOrderRule);
  const activeShaderGizmoBlockId = useTaktStore(
    (s) => s.activeShaderGizmoBlockId,
  );
  const activeScenes = useTaktStore((s) => s.activeScenes);
  const canUndo = useTaktStore((s) => s.canUndo);
  const canRedo = useTaktStore((s) => s.canRedo);
  const identifiedFixtureId = useTaktStore((s) => s.identifiedFixtureId);
  const setIdentifiedFixture = useTaktStore((s) => s.setIdentifiedFixture);
  const projectLoadNonce = useTaktStore((s) => s.projectLoadNonce);

  const toggleSelectFixtureInstance = useTaktStore(
    (s) => s.toggleSelectFixtureInstance,
  );
  const setSelectedFixtureIds = useTaktStore((s) => s.setSelectedFixtureIds);
  const createGroupFromSelectedFixtures = useTaktStore(
    (s) => s.createGroupFromSelectedFixtures,
  );
  const updateFixtureGridPos = useTaktStore((s) => s.updateFixtureGridPos);
  const batchUpdateFixtureGridPos = useTaktStore(
    (s) => s.batchUpdateFixtureGridPos,
  );
  const upsertFxBlock = useTaktStore((s) => s.upsertFxBlock);
  const applyCellSelectionPattern = useTaktStore(
    (s) => s.applyCellSelectionPattern,
  );
  const setSelectedCellIndices = useTaktStore(
    (s) => s.setSelectedCellIndices,
  );
  const toggleCellSelection = useTaktStore((s) => s.toggleCellSelection);
  const clearSelections = useTaktStore((s) => s.clearSelections);
  const gizmoAutoFit = useTaktStore((s) => s.gizmoAutoFit);
  const setGizmoAutoFit = useTaktStore((s) => s.setGizmoAutoFit);
  const shaderGizmoActive = useTaktStore((s) => s.shaderGizmoActive);
  const setShaderGizmoActive = useTaktStore((s) => s.setShaderGizmoActive);
  const lastAutoGizmoBlockId = useTaktStore((s) => s.lastAutoGizmoBlockId);
  const setLastAutoGizmoBlockId = useTaktStore((s) => s.setLastAutoGizmoBlockId);
  const setCanvasOrderRule = useTaktStore((s) => s.setCanvasOrderRule);
  const undoShow = useTaktStore((s) => s.undoShow);
  const redoShow = useTaktStore((s) => s.redoShow);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = useState<number>(1.0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [snapStep, setSnapStep] = useState<number>(0.05);
  const [selectionMode, setSelectionMode] = useState<"fixtures" | "cells">(
    "fixtures",
  );
  const [showSelectionPanels, setShowSelectionPanels] = useState<boolean>(!_compact);
  const [quickGroupName, setQuickGroupName] = useState<string>("Stage Group");
  const [arrangeMenuOpen, setArrangeMenuOpen] = useState(false);

  const handleQuickArrange = (preset: QuickArrangePreset) => {
    setArrangeMenuOpen(false);
    const pool =
      selectedFixtureIds.length >= 2
        ? showState.patch.filter((f) => selectedFixtureIds.includes(f.id))
        : showState.patch;
    if (pool.length === 0) return;
    const updates = computeQuickArrangePositions(pool, preset);
    void batchUpdateFixtureGridPos(updates);
  };
  const [dragRenderTick, setDragRenderTick] = useState<number>(0);
  const dragOverridesRef = useRef<Record<string, GridPos>>({});
  const gizmoDragCoalesceKeyRef = useRef<string | null>(null);
  const gizmoDragSeqRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);
  const lastAutoFittedNonceRef = useRef<number | null>(null);
  const canvasSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const spacePressedRef = useRef<boolean>(false);
  const momentaryLocateRef = useRef<string | null>(null);
  const momentaryLocateConsumedRef = useRef<boolean>(false);

  const fitAllFixtures = useCallback(
    (options?: { onlyIfOutOfView?: boolean }) => {
      const patch = showState.patch;
      if (patch.length === 0 && compiledCells.length === 0) {
        setZoom(1.0);
        setPan({ x: 0, y: 0 });
        return;
      }

      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;

      const includePoint = (x: number, y: number) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      };

      for (const cell of compiledCells) {
        includePoint(cell.canvas_xy[0], cell.canvas_xy[1]);
      }
      for (const fx of patch) {
        const gp = dragOverridesRef.current[fx.id] ?? fx.grid_pos;
        const rad = (gp.rotation * Math.PI) / 180;
        const cosR = Math.cos(rad);
        const sinR = Math.sin(rad);
        const hx = Math.max(0.04, Math.abs(gp.scale_x) * 0.5);
        const hy = Math.max(0.04, Math.abs(gp.scale_y) * 0.5);
        for (const sx of [-hx, hx]) {
          for (const sy of [-hy, hy]) {
            includePoint(
              gp.x + sx * cosR - sy * sinR,
              gp.y + sx * sinR + sy * cosR,
            );
          }
        }
      }

      if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
        setZoom(1.0);
        setPan({ x: 0, y: 0 });
        return;
      }

      const baseUnit = Math.min(CANVAS_WIDTH, CANVAS_HEIGHT) * VIEW_FIT;
      if (options?.onlyIfOutOfView) {
        const marginPx = 24;
        const sxMin = (minX - 0.5) * baseUnit + CANVAS_WIDTH * 0.5;
        const sxMax = (maxX - 0.5) * baseUnit + CANVAS_WIDTH * 0.5;
        const syMin = (minY - 0.5) * baseUnit + CANVAS_HEIGHT * 0.5;
        const syMax = (maxY - 0.5) * baseUnit + CANVAS_HEIGHT * 0.5;
        const fitsInDefaultView =
          sxMin >= marginPx &&
          sxMax <= CANVAS_WIDTH - marginPx &&
          syMin >= marginPx &&
          syMax <= CANVAS_HEIGHT - marginPx;
        if (fitsInDefaultView) {
          setZoom(1.0);
          setPan({ x: 0, y: 0 });
          return;
        }
      }

      const pad = 0.06;
      minX -= pad;
      maxX += pad;
      minY -= pad;
      maxY += pad;

      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const spanX = Math.max(0.2, maxX - minX);
      const spanY = Math.max(0.2, maxY - minY);

      const zoomX = (CANVAS_WIDTH * 0.9) / (spanX * baseUnit);
      const zoomY = (CANVAS_HEIGHT * 0.9) / (spanY * baseUnit);
      const nextZoom = Math.max(
        0.15,
        Math.min(2.5, Number(Math.min(zoomX, zoomY).toFixed(2))),
      );

      setZoom(nextZoom);
      setPan({
        x: Number((cx - 0.5).toFixed(3)),
        y: Number((cy - 0.5).toFixed(3)),
      });
    },
    [compiledCells, showState.patch],
  );

  // Automatically frame all fixtures on startup and whenever a new project is loaded
  useEffect(() => {
    if (showState.patch.length === 0 && compiledCells.length === 0) {
      return;
    }
    if (lastAutoFittedNonceRef.current === projectLoadNonce) {
      return;
    }
    lastAutoFittedNonceRef.current = projectLoadNonce;
    fitAllFixtures({ onlyIfOutOfView: true });
  }, [compiledCells.length, fitAllFixtures, projectLoadNonce, showState.patch.length]);
  const [marqueeRect, setMarqueeRect] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  } | null>(null);

  const [gizmoState, setGizmoState] = useState<{
    centerX: number;
    centerY: number;
    directionDeg: number;
    spatialFreq: number;
    boxHalfX: number;
    boxHalfY: number;
  }>({
    centerX: 0.5,
    centerY: 0.5,
    directionDeg: 45,
    spatialFreq: 1.0,
    boxHalfX: 0.2,
    boxHalfY: 0.2,
  });

  const [dragState, setDragState] = useState<
    | {
        fixtureId: string;
        mode: "move" | "rotate";
        startPos: { x: number; y: number };
        initialGridPositions: Record<string, GridPos>;
      }
    | {
        mode: "pan";
        startClient: { x: number; y: number };
        startPan: { x: number; y: number };
      }
    | { mode: "marquee"; startPos: { x: number; y: number } }
    | {
        mode:
          | "shader_center"
          | "shader_angle"
          | "shader_scale"
          | "shader_scale_x"
          | "shader_scale_y";
      }
    | null
  >(null);

  const activeShaderBlock = useMemo(() => {
    const hasShader = (b: { elements: { kind: string }[] } | undefined | null) =>
      Boolean(b && b.elements.some((el) => el.kind === "spatial_shader_2d"));
    if (activeShaderGizmoBlockId) {
      const found = showState.fx_library.find(
        (b) => b.id === activeShaderGizmoBlockId,
      );
      if (hasShader(found)) return found!;
    }
    if (selectedSceneId) {
      const selScene = showState.scenes.find((s) => s.id === selectedSceneId);
      if (selScene) {
        for (const refId of selScene.block_refs) {
          const blk = showState.fx_library.find((b) => b.id === refId);
          if (hasShader(blk)) return blk!;
        }
        return null;
      }
    }
    for (const inst of activeScenes) {
      const actScene = showState.scenes.find((s) => s.id === inst.scene_id);
      for (const refId of actScene?.block_refs ?? []) {
        const blk = showState.fx_library.find((b) => b.id === refId);
        if (hasShader(blk)) return blk!;
      }
    }
    return null;
  }, [
    activeScenes,
    activeShaderGizmoBlockId,
    selectedSceneId,
    showState.fx_library,
    showState.scenes,
  ]);

  useEffect(() => {
    const shaderEl = activeShaderBlock?.elements.find(
      (el) => el.kind === "spatial_shader_2d",
    );
    if (shaderEl && shaderEl.kind === "spatial_shader_2d") {
      const [boxHalfX, boxHalfY] = resolveGizmoHalfExtents(
        shaderEl.spatial_freq,
        shaderEl.box_half_x,
        shaderEl.box_half_y,
      );
      setGizmoState({
        centerX: shaderEl.center_x,
        centerY: shaderEl.center_y,
        directionDeg: shaderEl.direction_deg,
        spatialFreq: shaderEl.spatial_freq,
        boxHalfX,
        boxHalfY,
      });
      if (activeShaderBlock && lastAutoGizmoBlockId !== activeShaderBlock.id) {
        setLastAutoGizmoBlockId(activeShaderBlock.id);
        setShaderGizmoActive(true);
      }
    } else {
      if (lastAutoGizmoBlockId !== null) {
        setLastAutoGizmoBlockId(null);
      }
      if (shaderGizmoActive) {
        setShaderGizmoActive(false);
      }
    }
  }, [
    activeShaderBlock,
    lastAutoGizmoBlockId,
    shaderGizmoActive,
    setLastAutoGizmoBlockId,
    setShaderGizmoActive,
  ]);

  const selectedFixture = useMemo(
    () =>
      showState.patch.find((f) => f.id === selectedFixtureInstanceId) ??
      null,
    [selectedFixtureInstanceId, showState.patch],
  );

  const fixtureHasColorById = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const fx of showState.patch) {
      const detail = fixtureDetailsCache[fx.profile];
      const mode = detail?.expanded_modes.find((m) => m.name === fx.mode);
      const hasColorCh = mode
        ? mode.channels.some((ch) => ch.role.kind === "color_intensity")
        : true;
      map.set(fx.id, hasColorCh);
    }
    return map;
  }, [fixtureDetailsCache, showState.patch]);

  const selectedFixtureSet = useMemo(
    () => new Set(selectedFixtureIds),
    [selectedFixtureIds],
  );

  const [orderRule, setOrderRule] = useState<OrderRuleStr>(canvasOrderRule);
  const [targetRefInput, setTargetRefInput] = useState<string>(
    selectedFixture ? `${selectedFixture.id}:0..7` : "fx_001:0..7",
  );
  const [hasCustomTargetRef, setHasCustomTargetRef] = useState<boolean>(false);

  const handleOrderChange = (nextRule: OrderRuleStr) => {
    setOrderRule(nextRule);
    setCanvasOrderRule(nextRule);
  };

  useEffect(() => {
    if (!hasCustomTargetRef && selectedFixture) {
      const detail = fixtureDetailsCache[selectedFixture.profile];
      const mode = detail?.expanded_modes.find(
        (m) => m.name === selectedFixture.mode,
      );
      const count = mode?.cells.length ?? 1;
      const last = Math.max(0, count - 1);
      setTargetRefInput(
        last > 0
          ? `${selectedFixture.id}:0..${last}`
          : selectedFixture.id,
      );
    }
  }, [fixtureDetailsCache, hasCustomTargetRef, selectedFixture]);

  const toScreenPx = (nx: number, ny: number, w: number, h: number) => {
    const unit = Math.min(w, h) * zoom * VIEW_FIT;
    return {
      sx: (nx - 0.5 - pan.x) * unit + w * 0.5,
      sy: (ny - 0.5 - pan.y) * unit + h * 0.5,
    };
  };

  const activeGroupCellKeys = useMemo(() => {
    const keys = new Set<string>();
    if (activeGroupFilterId === "all") return keys;
    const grp = showState.groups.find((g) => g.id === activeGroupFilterId);
    if (!grp) return keys;
    for (const targetRef of grp.targets) {
      const trimmed = targetRef.trim();
      const colonIdx = trimmed.indexOf(":");
      const fxId = colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx).trim();
      const fx = showState.patch.find((f) => f.id === fxId);
      if (!fx) continue;
      const detail = fixtureDetailsCache[fx.profile];
      const mode = detail?.expanded_modes.find((m) => m.name === fx.mode);
      const cellCount = mode?.cells.length ?? 1;
      for (const cIdx of expandTargetRange(trimmed, cellCount)) {
        keys.add(`${fxId}:${cIdx}`);
      }
    }
    return keys;
  }, [
    activeGroupFilterId,
    fixtureDetailsCache,
    showState.groups,
    showState.patch,
  ]);

  const activeGroupObj = useMemo(
    () =>
      activeGroupFilterId !== "all"
        ? (showState.groups.find((g) => g.id === activeGroupFilterId) ?? null)
        : null,
    [activeGroupFilterId, showState.groups],
  );

  const activeGroupFixtureIds = useMemo(() => {
    const ids = new Set<string>();
    if (!activeGroupObj) return ids;
    for (const key of activeGroupCellKeys) {
      const fxId = key.split(":")[0];
      if (fxId) ids.add(fxId);
    }
    return ids;
  }, [activeGroupObj, activeGroupCellKeys]);

  const selectedScene = useMemo(
    () =>
      showState.scenes.find((s) => s.id === selectedSceneId) ??
      showState.scenes[0] ??
      null,
    [selectedSceneId, showState.scenes],
  );

  const sceneAffected = useMemo(() => {
    const fixtureIds = new Set<string>();
    const cellKeys = new Set<string>();
    if (!selectedScene) return { fixtureIds, cellKeys, isSubset: false };
    const blk = selectedScene.block_refs[0]
      ? showState.fx_library.find((b) => b.id === selectedScene.block_refs[0])
      : null;
    const rawTarget = (
      selectedScene.target_group ??
      blk?.target_group ??
      "all"
    ).trim();
    if (!rawTarget || rawTarget === "all") {
      for (const fx of showState.patch) {
        fixtureIds.add(fx.id);
      }
      for (const cell of compiledCells) {
        cellKeys.add(`${cell.fixture_id}:${cell.cell_index}`);
      }
      return { fixtureIds, cellKeys, isSubset: false };
    }
    const grp = showState.groups.find((g) => g.id === rawTarget);
    const refs = grp
      ? grp.targets
      : rawTarget
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
    for (const targetRef of refs) {
      const trimmed = targetRef.trim();
      const colonIdx = trimmed.indexOf(":");
      const fxId = colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx).trim();
      const fx = showState.patch.find((f) => f.id === fxId);
      if (!fx) continue;
      fixtureIds.add(fx.id);
      const detail = fixtureDetailsCache[fx.profile];
      const mode = detail?.expanded_modes.find((m) => m.name === fx.mode);
      const cellCount = mode?.cells.length ?? 1;
      for (const cIdx of expandTargetRange(trimmed, cellCount)) {
        cellKeys.add(`${fxId}:${cIdx}`);
      }
    }
    return { fixtureIds, cellKeys, isSubset: true };
  }, [
    compiledCells,
    fixtureDetailsCache,
    selectedScene,
    showState.fx_library,
    showState.groups,
    showState.patch,
  ]);

  const cellBadgeNumbers = useMemo(() => {
    const n = compiledCells.length;
    if (n === 0) return [];
    const pairs = compiledCells.map((_, idx) => ({
      idx,
      u: computeOrderU(orderRule, idx, n),
    }));
    const sorted = [...pairs].sort((a, b) => a.u - b.u || a.idx - b.idx);
    const rankByIdx = new Array<number>(n).fill(1);
    sorted.forEach((p, rank) => {
      rankByIdx[p.idx] = rank + 1;
    });
    return rankByIdx;
  }, [compiledCells, orderRule]);

  // Precompute static cell geometry & selection metadata whenever layout/selection changes
  // so 44 Hz live RGBD updates never recompute coordinates or trigger React re-renders.
  const cachedCellLayout = useMemo(() => {
    const w = CANVAS_WIDTH;
    const h = CANVAS_HEIGHT;
    const unit = Math.min(w, h) * zoom * VIEW_FIT;
    const toPx = (nx: number, ny: number): [number, number] => [
      w * 0.5 + (nx - 0.5 - pan.x) * unit,
      h * 0.5 + (ny - 0.5 - pan.y) * unit,
    ];
    const selectedCellSet = new Set(selectedCellIndices);
    const overrides = dragOverridesRef.current;
    const fxPatchById = new Map(showState.patch.map((f) => [f.id, f]));
    const defaultCellSize = Math.round(16 * Math.min(4.0, Math.max(0.75, zoom)));
    const fixtureScreenCoords = new Map<string, Array<[number, number]>>();
    const cellScreenCoords: Array<[number, number]> = compiledCells.map((cell) => {
      const baseFx = fxPatchById.get(cell.fixture_id);
      const ov = overrides[cell.fixture_id];
      let cellX = cell.canvas_xy[0];
      let cellY = cell.canvas_xy[1];
      if (baseFx && ov) {
        if (ov.rotation !== baseFx.grid_pos.rotation) {
          const dx = cellX - baseFx.grid_pos.x;
          const dy = cellY - baseFx.grid_pos.y;
          const dRad = ((ov.rotation - baseFx.grid_pos.rotation) * Math.PI) / 180;
          const cosD = Math.cos(dRad);
          const sinD = Math.sin(dRad);
          cellX = ov.x + (dx * cosD - dy * sinD);
          cellY = ov.y + (dx * sinD + dy * cosD);
        } else {
          cellX += ov.x - baseFx.grid_pos.x;
          cellY += ov.y - baseFx.grid_pos.y;
        }
      }
      const pt = toPx(cellX, cellY);
      const list = fixtureScreenCoords.get(cell.fixture_id);
      if (list) list.push(pt);
      else fixtureScreenCoords.set(cell.fixture_id, [pt]);
      return pt;
    });

    const fixtureCellSizeById = new Map<string, number>();
    for (const [fxId, pts] of fixtureScreenCoords.entries()) {
      if (pts.length < 2) {
        fixtureCellSizeById.set(fxId, defaultCellSize);
        continue;
      }
      let minDist = Infinity;
      for (let i = 1; i < pts.length; i++) {
        const dist = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        if (dist > 0.5 && dist < minDist) minDist = dist;
      }
      const adaptive = Number.isFinite(minDist)
        ? Math.max(9, Math.min(defaultCellSize, Math.floor(minDist - 3)))
        : defaultCellSize;
      fixtureCellSizeById.set(fxId, adaptive);
    }

    return compiledCells.map((cell, idx) => {
      const [cx, cy] = cellScreenCoords[idx];
      const cellSize = fixtureCellSizeById.get(cell.fixture_id) ?? defaultCellSize;
      const cellKey = `${cell.fixture_id}:${cell.cell_index}`;
      return {
        cx,
        cy,
        cellSize,
        half: cellSize * 0.5,
        isColorCapable: fixtureHasColorById.get(cell.fixture_id) ?? true,
        isSelected:
          selectedFixture?.id === cell.fixture_id ||
          selectedFixtureSet.has(cell.fixture_id),
        isPatternSelected: selectedCellSet.has(idx),
        isGroupHighlighted: activeGroupCellKeys.has(cellKey),
        isGroupDimmed:
          activeGroupFilterId !== "all" && !activeGroupCellKeys.has(cellKey),
        isSceneTargeted: sceneAffected.isSubset && sceneAffected.cellKeys.has(cellKey),
        badgeText: cellSize >= 14 ? String(cellBadgeNumbers[idx] ?? idx + 1) : "",
      };
    });
  }, [
    activeGroupCellKeys,
    activeGroupFilterId,
    cellBadgeNumbers,
    compiledCells,
    dragRenderTick,
    fixtureHasColorById,
    pan,
    sceneAffected,
    selectedCellIndices,
    selectedFixture,
    selectedFixtureSet,
    showState.patch,
    zoom,
  ]);

  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr =
      typeof window !== "undefined"
        ? Math.min(3, Math.max(1, window.devicePixelRatio || 1))
        : 1;
    const measuredW = canvasSizeRef.current.w || canvas.clientWidth || CANVAS_WIDTH;
    const measuredH = canvasSizeRef.current.h || canvas.clientHeight || CANVAS_HEIGHT;
    const cssScale =
      measuredW > 0 && measuredH > 0
        ? Math.min(measuredW / CANVAS_WIDTH, measuredH / CANVAS_HEIGHT)
        : 1;
    const renderScale = Math.max(0.5, Math.min(4, cssScale * dpr));
    const targetW = Math.max(1, Math.round(CANVAS_WIDTH * renderScale));
    const targetH = Math.max(1, Math.round(CANVAS_HEIGHT * renderScale));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    if (typeof ctx.setTransform === "function") {
      ctx.setTransform(targetW / CANVAS_WIDTH, 0, 0, targetH / CANVAS_HEIGHT, 0, 0);
    }

    const cellPreviewRgbd = useTaktStore.getState().cellPreviewRgbd;
    const w = CANVAS_WIDTH;
    const h = CANVAS_HEIGHT;

    ctx.fillStyle = "#0A0F18";
    ctx.fillRect(0, 0, w, h);

    // Background grid scaled to snapStep (auto-coarsened if lines would be < 6px apart)
    const unitPx = Math.min(w, h) * zoom * VIEW_FIT;
    let gridStep = snapStep;
    while (gridStep * unitPx < 6) {
      gridStep *= 2;
    }
    const minNx = (0 - w * 0.5) / unitPx + 0.5 + pan.x;
    const maxNx = (w - w * 0.5) / unitPx + 0.5 + pan.x;
    const minNy = (0 - h * 0.5) / unitPx + 0.5 + pan.y;
    const maxNy = (h - h * 0.5) / unitPx + 0.5 + pan.y;
    const startIx = Math.floor(minNx / gridStep);
    const endIx = Math.ceil(maxNx / gridStep);
    const startIy = Math.floor(minNy / gridStep);
    const endIy = Math.ceil(maxNy / gridStep);

    ctx.strokeStyle = "#162030";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = startIx; i <= endIx; i++) {
      const pX = toScreenPx(i * gridStep, 0, w, h).sx;
      if (pX >= 0 && pX <= w) {
        ctx.moveTo(pX, 0);
        ctx.lineTo(pX, h);
      }
    }
    for (let i = startIy; i <= endIy; i++) {
      const pY = toScreenPx(0, i * gridStep, w, h).sy;
      if (pY >= 0 && pY <= h) {
        ctx.moveTo(0, pY);
        ctx.lineTo(w, pY);
      }
    }
    ctx.stroke();

    // [0..1] Stage Boundary Box
    const stageTL = toScreenPx(0, 0, w, h);
    const stageBR = toScreenPx(1, 1, w, h);
    ctx.strokeStyle = "#2A3A4E";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(
      stageTL.sx,
      stageTL.sy,
      stageBR.sx - stageTL.sx,
      stageBR.sy - stageTL.sy,
    );

    const centerPx = toScreenPx(0.5, 0.5, w, h);
    ctx.strokeStyle = "#2A374C";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(centerPx.sx, 0);
    ctx.lineTo(centerPx.sx, h);
    ctx.moveTo(0, centerPx.sy);
    ctx.lineTo(w, centerPx.sy);
    ctx.stroke();
    ctx.setLineDash([]);

    const overrides = dragOverridesRef.current;

    // Live semi-transparent animated 2D shader preview directly inside the gizmo rectangle (behind fixtures)
    if (shaderGizmoActive && activeShaderBlock) {
      const shaderEl = activeShaderBlock.elements.find(
        (el) => el.kind === "spatial_shader_2d",
      );
      if (shaderEl && shaderEl.kind === "spatial_shader_2d") {
        const minNxG = gizmoState.centerX - gizmoState.boxHalfX;
        const minNyG = gizmoState.centerY - gizmoState.boxHalfY;
        const boxSpanX = gizmoState.boxHalfX * 2;
        const boxSpanY = gizmoState.boxHalfY * 2;
        const gridRes = 18;
        const activePal = showState.color_palettes.find(
          (p) => p.id === shaderEl.palette_ref,
        );
        const stops =
          shaderEl.inline_colors && shaderEl.inline_colors.length > 0
            ? shaderEl.inline_colors
            : activePal
              ? getPaletteColors(activePal)
              : getPaletteColors(DEFAULT_COLOR_PALETTES[0]);
        const isColor = shaderEl.trait === "color";
        const nowSec = performance.now() / 1000;
        const bpm = showState.bpm || 120;
        const phaseOffset = shaderEl.phase_offset ?? 0;
        let basePhaseCycles: number;
        if (shaderEl.speed_hz && shaderEl.speed_hz > 0) {
          basePhaseCycles = nowSec * shaderEl.speed_hz + phaseOffset;
        } else if (shaderEl.rate_beats && shaderEl.rate_beats > 0) {
          basePhaseCycles =
            ((nowSec * bpm) / 60) / Math.max(0.1, shaderEl.rate_beats) +
            phaseOffset;
        } else if (shaderEl.rate_cycles === 0) {
          basePhaseCycles = phaseOffset;
        } else {
          const durBeats = Math.max(0.05, activeShaderBlock.duration_beats || 4);
          basePhaseCycles =
            (((nowSec * bpm) / 60) / durBeats) * (shaderEl.rate_cycles ?? 1) +
            phaseOffset;
        }

        ctx.save();
        ctx.globalAlpha = 0.34;
        for (let gy = 0; gy < gridRes; gy++) {
          for (let gx = 0; gx < gridRes; gx++) {
            const nx0 = minNxG + (gx / gridRes) * boxSpanX;
            const ny0 = minNyG + (gy / gridRes) * boxSpanY;
            const nx1 = minNxG + ((gx + 1) / gridRes) * boxSpanX;
            const ny1 = minNyG + ((gy + 1) / gridRes) * boxSpanY;
            const sampleNx = (nx0 + nx1) * 0.5;
            const sampleNy = (ny0 + ny1) * 0.5;
            const s = evaluateSpatialShader2DPhase({
              shader: shaderEl.shader,
              normXy: [sampleNx, sampleNy],
              basePhaseCycles,
              spatialFreq: gizmoState.spatialFreq,
              colorWidth: shaderEl.color_width ?? 1,
              directionDeg: gizmoState.directionDeg,
              centerX: gizmoState.centerX,
              centerY: gizmoState.centerY,
              transform: shaderEl.transform,
              boxHalfX: boxSpanX * 0.5,
              boxHalfY: boxSpanY * 0.5,
            });
            if (isColor) {
              const linRgb = sampleOklabStopsLinear(
                stops,
                s,
                shaderEl.gradient ?? 1,
                shaderEl.grayscale ?? false,
                true,
              );
              ctx.fillStyle = linearRgbToSrgbHex(linRgb);
            } else {
              const v = Math.round(Math.max(0, Math.min(1, s)) * 235);
              ctx.fillStyle = `rgb(${v}, ${v}, ${v})`;
            }
            const p0 = toScreenPx(nx0, ny0, w, h);
            const p1 = toScreenPx(nx1, ny1, w, h);
            ctx.fillRect(
              p0.sx,
              p0.sy,
              Math.max(1, p1.sx - p0.sx + 0.5),
              Math.max(1, p1.sy - p0.sy + 0.5),
            );
          }
        }
        ctx.restore();
      }
    }

    // Draw lighting cells as crisp Daslight-style numbered squares using precomputed layout
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let lastBadgeFontPx = -1;
    for (let idx = 0; idx < cachedCellLayout.length; idx++) {
      const c = cachedCellLayout[idx];
      const base = idx * 4;
      const r = cellPreviewRgbd[base] ?? 0;
      const g = cellPreviewRgbd[base + 1] ?? 0;
      const b = cellPreviewRgbd[base + 2] ?? 0;
      const d = cellPreviewRgbd[base + 3] ?? 0;

      const scale = d / 255;
      const hasColor = r + g + b > 0;
      const litR = hasColor
        ? Math.round(r * scale)
        : !c.isColorCapable
          ? Math.round(210 * scale)
          : 0;
      const litG = hasColor
        ? Math.round(g * scale)
        : !c.isColorCapable
          ? Math.round(218 * scale)
          : 0;
      const litB = hasColor
        ? Math.round(b * scale)
        : !c.isColorCapable
          ? Math.round(228 * scale)
          : 0;
      const hasOutput = hasColor
        ? litR + litG + litB > 0
        : !c.isColorCapable && d > 0;

      ctx.globalAlpha = c.isGroupDimmed ? 0.25 : 1.0;

      if (c.isGroupHighlighted || c.isSceneTargeted) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = c.isGroupHighlighted ? "#8833AA" : "#10B981";
        ctx.strokeRect(
          c.cx - c.half - 3,
          c.cy - c.half - 3,
          c.cellSize + 6,
          c.cellSize + 6,
        );
      }

      ctx.fillStyle = hasOutput
        ? `rgb(${litR}, ${litG}, ${litB})`
        : "#0D1117";
      ctx.fillRect(c.cx - c.half, c.cy - c.half, c.cellSize, c.cellSize);

      ctx.lineWidth = c.isPatternSelected ? 2 : c.isSelected ? 1.5 : 1;
      ctx.strokeStyle = c.isPatternSelected
        ? "#F2F6FB"
        : c.isSelected
          ? "#FF5500"
          : "#8898A8";
      ctx.strokeRect(c.cx - c.half, c.cy - c.half, c.cellSize, c.cellSize);

      if (c.badgeText) {
        const badgeFontPx = Math.max(9, Math.min(20, Math.round(c.cellSize * 0.46)));
        if (badgeFontPx !== lastBadgeFontPx) {
          ctx.font = `${badgeFontPx}px monospace`;
          lastBadgeFontPx = badgeFontPx;
        }
        const luminance = 0.299 * litR + 0.587 * litG + 0.114 * litB;
        ctx.fillStyle = hasOutput && luminance > 140 ? "#0A0F18" : "#F2F6FB";
        ctx.fillText(c.badgeText, c.cx, c.cy);
      }
      ctx.globalAlpha = 1.0;
    }
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    // Draw fixture anchors & selection rings (+ 1..N order badges in 1D FX mode)
    const show1DOrderBadges = Boolean(
      selectedScene &&
        !activeShaderBlock &&
        showState.fx_library.some(
          (b) =>
            selectedScene.block_refs.includes(b.id) &&
            b.elements.some((el) => el.kind === "curve_1d" || el.kind === "step_chase"),
        ),
    );
    ctx.font = "11px monospace";
    showState.patch.forEach((fx, fxIdx) => {
      const effPos = overrides[fx.id] ?? fx.grid_pos;
      const { sx: fxX, sy: fxY } = toScreenPx(effPos.x, effPos.y, w, h);
      const isPrimary = selectedFixture?.id === fx.id;
      const isMulti = selectedFixtureSet.has(fx.id);
      const isDimmedByGroup =
        activeGroupFilterId !== "all" && !activeGroupFixtureIds.has(fx.id);
      ctx.globalAlpha = isDimmedByGroup ? 0.25 : 1.0;

      if (isMulti || isPrimary) {
        ctx.strokeStyle = "#FF6B2B";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(fxX, fxY, 12, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = isPrimary || isMulti ? "#FF6B2B" : "#E2E8F0";
      ctx.beginPath();
      ctx.arc(fxX, fxY, 3, 0, Math.PI * 2);
      ctx.fill();

      if (isPrimary) {
        const rad = (effPos.rotation * Math.PI) / 180;
        const unit = Math.min(w, h) * zoom * VIEW_FIT;
        const handleNormR = getFixtureRotationHandleRadius(
          fx.id,
          effPos,
          compiledCells,
          fx.grid_pos,
        );
        const hx = fxX + Math.cos(rad) * (handleNormR * unit);
        const hy = fxY + Math.sin(rad) * (handleNormR * unit);
        ctx.strokeStyle = "#FF5500";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(fxX, fxY);
        ctx.lineTo(hx, hy);
        ctx.stroke();

        ctx.fillStyle = "#FF5500";
        ctx.beginPath();
        ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#F2F6FB";
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }

      const labelPrefix = show1DOrderBadges ? `#${fxIdx + 1} ` : "";
      ctx.fillStyle = isPrimary || isMulti ? "#FF6B2B" : "#94A3B8";
      ctx.fillText(
        `${labelPrefix}${fx.name}`,
        Math.min(w - 90, fxX + 10),
        Math.max(14, fxY - 8),
      );
      ctx.globalAlpha = 1.0;
    });

    // Marquee Rubber-Band Selection Box
    if (marqueeRect) {
      const p0 = toScreenPx(marqueeRect.x0, marqueeRect.y0, w, h);
      const p1 = toScreenPx(marqueeRect.x1, marqueeRect.y1, w, h);
      const rx = Math.min(p0.sx, p1.sx);
      const ry = Math.min(p0.sy, p1.sy);
      const rw = Math.abs(p1.sx - p0.sx);
      const rh = Math.abs(p1.sy - p0.sy);
      ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = "#38BDF8";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.setLineDash([]);
    }

    // Interactive 2D Shader Gizmo
    if (shaderGizmoActive && activeShaderBlock) {
      const tl = toScreenPx(
        gizmoState.centerX - gizmoState.boxHalfX,
        gizmoState.centerY - gizmoState.boxHalfY,
        w,
        h,
      );
      const br = toScreenPx(
        gizmoState.centerX + gizmoState.boxHalfX,
        gizmoState.centerY + gizmoState.boxHalfY,
        w,
        h,
      );
      const cPx = toScreenPx(gizmoState.centerX, gizmoState.centerY, w, h);

      ctx.strokeStyle = "#EC4899";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(tl.sx, tl.sy, br.sx - tl.sx, br.sy - tl.sy);
      ctx.setLineDash([]);
      ctx.fillStyle = "#EC4899";
      ctx.fillRect(br.sx - 5, br.sy - 5, 10, 10);
      ctx.fillRect(br.sx - 4, cPx.sy - 4, 8, 8);
      ctx.fillRect(cPx.sx - 4, br.sy - 4, 8, 8);

      ctx.strokeStyle = "#38BDF8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cPx.sx - 8, cPx.sy);
      ctx.lineTo(cPx.sx + 8, cPx.sy);
      ctx.moveTo(cPx.sx, cPx.sy - 8);
      ctx.lineTo(cPx.sx, cPx.sy + 8);
      ctx.stroke();

      const angRad = (gizmoState.directionDeg * Math.PI) / 180;
      const ax = cPx.sx + Math.cos(angRad) * 42;
      const ay = cPx.sy + Math.sin(angRad) * 42;
      ctx.strokeStyle = "#38BDF8";
      ctx.beginPath();
      ctx.moveTo(cPx.sx, cPx.sy);
      ctx.lineTo(ax, ay);
      ctx.stroke();
      ctx.fillStyle = "#38BDF8";
      ctx.beginPath();
      ctx.arc(ax, ay, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [
    activeShaderBlock,
    cachedCellLayout,
    gizmoState,
    marqueeRect,
    pan,
    selectedFixture,
    selectedFixtureSet,
    shaderGizmoActive,
    showState.bpm,
    showState.color_palettes,
    showState.patch,
    snapStep,
    zoom,
  ]);

  const drawCanvasRef = useRef(drawCanvas);
  drawCanvasRef.current = drawCanvas;

  // Repaint whenever layout, selection, or static state changes
  useEffect(() => {
    drawCanvas();
  }, [drawCanvas]);

  // Repaint at native HiDPI pixel density when canvas or split pane resizes (caches size to avoid 44 Hz layout reflow)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const updateSize = () => {
      const rect = canvas.getBoundingClientRect();
      canvasSizeRef.current = { w: rect.width, h: rect.height };
      drawCanvasRef.current();
    };
    updateSize();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateSize);
      ro.observe(canvas);
    }
    window.addEventListener("resize", updateSize);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", updateSize);
    };
  }, []);

  // Imperative 44 Hz live frame subscription: draws directly on canvas via rAF with 0 React re-renders
  useEffect(() => {
    let liveRafId: number | null = null;
    const unsubscribe = useTaktStore.subscribe((state, prev) => {
      if (state.cellPreviewRgbd === prev.cellPreviewRgbd) return;
      if (typeof requestAnimationFrame === "function") {
        if (liveRafId === null) {
          liveRafId = requestAnimationFrame(() => {
            liveRafId = null;
            drawCanvasRef.current();
          });
        }
      } else {
        drawCanvasRef.current();
      }
    });
    return () => {
      unsubscribe();
      if (liveRafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(liveRafId);
      }
    };
  }, []);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    registerCanvasGeometry(() => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = getCanvasContentRect(canvas);
      if (rect.width <= 0 || rect.height <= 0) return null;

      const unit = Math.min(rect.width, rect.height) * zoom * VIEW_FIT;
      const toClient = (nx: number, ny: number) => ({
        x: Number(
          (rect.left + rect.width * 0.5 + (nx - 0.5 - pan.x) * unit).toFixed(1),
        ),
        y: Number(
          (rect.top + rect.height * 0.5 + (ny - 0.5 - pan.y) * unit).toFixed(1),
        ),
      });

      const overrides = dragOverridesRef.current;
      const fixtures = showState.patch.map((fx) => {
        const eff = overrides[fx.id] ?? fx.grid_pos;
        const center = toClient(eff.x, eff.y);
        const rad = (eff.rotation * Math.PI) / 180;
        const handleNormR = getFixtureRotationHandleRadius(
          fx.id,
          eff,
          compiledCells,
          fx.grid_pos,
        );
        const handle = toClient(
          eff.x + Math.cos(rad) * handleNormR,
          eff.y + Math.sin(rad) * handleNormR,
        );
        return {
          id: fx.id,
          name: fx.name,
          gridX: eff.x,
          gridY: eff.y,
          rotation: eff.rotation,
          clientX: center.x,
          clientY: center.y,
          rotationHandleX: handle.x,
          rotationHandleY: handle.y,
        };
      });

      let shaderGizmo = null;
      if (shaderGizmoActive && activeShaderBlock) {
        const center = toClient(gizmoState.centerX, gizmoState.centerY);
        const scaleHandle = toClient(
          gizmoState.centerX + gizmoState.boxHalfX,
          gizmoState.centerY + gizmoState.boxHalfY,
        );
        const angRad = (gizmoState.directionDeg * Math.PI) / 180;
        const unitCanvas = Math.min(CANVAS_WIDTH, CANVAS_HEIGHT) * zoom * VIEW_FIT;
        const angleHandle = toClient(
          gizmoState.centerX + (Math.cos(angRad) * 42) / unitCanvas,
          gizmoState.centerY + (Math.sin(angRad) * 42) / unitCanvas,
        );
        shaderGizmo = {
          active: true,
          blockId: activeShaderBlock?.id ?? null,
          centerNormX: gizmoState.centerX,
          centerNormY: gizmoState.centerY,
          directionDeg: gizmoState.directionDeg,
          spatialFreq: gizmoState.spatialFreq,
          centerClientX: center.x,
          centerClientY: center.y,
          angleHandleClientX: angleHandle.x,
          angleHandleClientY: angleHandle.y,
          scaleHandleClientX: scaleHandle.x,
          scaleHandleClientY: scaleHandle.y,
        };
      }

      return {
        canvasRect: {
          left: Number(rect.left.toFixed(1)),
          top: Number(rect.top.toFixed(1)),
          width: Number(rect.width.toFixed(1)),
          height: Number(rect.height.toFixed(1)),
        },
        zoom,
        pan: { ...pan },
        fixtures,
        shaderGizmo,
      };
    });
    return () => registerCanvasGeometry(null);
  }, [activeShaderBlock, compiledCells, gizmoState, pan, shaderGizmoActive, showState.patch, zoom]);

  // Non-passive wheel listener for scroll-to-zoom (avoids Chromium passive listener error)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: globalThis.WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 1) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      setZoom((z) =>
        Math.max(0.15, Math.min(12.0, Number((z * factor).toFixed(2)))),
      );
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  // Track Spacebar for Space+drag canvas panning (without interfering with inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      spacePressedRef.current = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") spacePressedRef.current = false;
    };
    const onBlur = () => {
      spacePressedRef.current = false;
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const toNormalizedCanvasPos = (
    e: PointerEvent<HTMLCanvasElement>,
  ): { x: number; y: number } => {
    const rect = getCanvasContentRect(e.currentTarget);
    if (rect.width <= 0 || rect.height <= 0) return { x: 0.5, y: 0.5 };
    const unit = Math.min(rect.width, rect.height) * zoom * VIEW_FIT;
    const nx = (e.clientX - (rect.left + rect.width * 0.5)) / unit + 0.5 + pan.x;
    const ny = (e.clientY - (rect.top + rect.height * 0.5)) / unit + 0.5 + pan.y;
    return { x: Number(nx.toFixed(3)), y: Number(ny.toFixed(3)) };
  };

  const commitShaderGizmoUpdate = (
    next: typeof gizmoState,
    coalesceKey?: string,
  ) => {
    setGizmoState(next);
    if (!activeShaderBlock) return;
    const updatedElements = activeShaderBlock.elements.map((el) =>
      el.kind === "spatial_shader_2d"
        ? {
            ...el,
            center_x: next.centerX,
            center_y: next.centerY,
            direction_deg: next.directionDeg,
            spatial_freq: next.spatialFreq,
            box_half_x: next.boxHalfX,
            box_half_y: next.boxHalfY,
          }
        : el,
    );
    void upsertFxBlock(
      { ...activeShaderBlock, elements: updatedElements },
      coalesceKey,
    );
  };

  const fitActiveGizmoToTargets = () => {
    if (!activeShaderBlock) return;
    const bounds = computeTargetGizmoBounds({
      compiledCells,
      patch: showState.patch,
      groups: showState.groups,
      targetGroup: selectedScene?.target_group ?? activeShaderBlock.target_group,
      fallbackFixtureIds: selectedFixtureIds,
    });
    commitShaderGizmoUpdate({
      ...gizmoState,
      centerX: bounds.centerX,
      centerY: bounds.centerY,
      boxHalfX: bounds.boxHalfX,
      boxHalfY: bounds.boxHalfY,
      spatialFreq: bounds.spatialFreq,
    });
  };

  const lastPatchPosSigRef = useRef<string>("");
  useEffect(() => {
    const posSig = showState.patch
      .map(
        (f) =>
          `${f.id}:${f.grid_pos.x.toFixed(3)},${f.grid_pos.y.toFixed(3)},${f.grid_pos.rotation.toFixed(1)},${f.grid_pos.scale_x.toFixed(3)},${f.grid_pos.scale_y.toFixed(3)}`,
      )
      .join("|");
    if (!lastPatchPosSigRef.current) {
      lastPatchPosSigRef.current = posSig;
      return;
    }
    if (posSig === lastPatchPosSigRef.current) return;
    if (dragState) return;
    lastPatchPosSigRef.current = posSig;

    if (!gizmoAutoFit || !activeShaderBlock) return;
    const bounds = computeTargetGizmoBounds({
      compiledCells,
      patch: showState.patch,
      groups: showState.groups,
      targetGroup: selectedScene?.target_group ?? activeShaderBlock.target_group,
      fallbackFixtureIds: selectedFixtureIds,
    });
    const shaderEl = activeShaderBlock.elements.find(
      (el) => el.kind === "spatial_shader_2d",
    );
    if (!shaderEl || shaderEl.kind !== "spatial_shader_2d") return;
    const diff =
      Math.abs(shaderEl.center_x - bounds.centerX) +
      Math.abs(shaderEl.center_y - bounds.centerY) +
      Math.abs((shaderEl.box_half_x ?? bounds.boxHalfX) - bounds.boxHalfX) +
      Math.abs((shaderEl.box_half_y ?? bounds.boxHalfY) - bounds.boxHalfY);
    if (diff > 0.004) {
      commitShaderGizmoUpdate({
        centerX: bounds.centerX,
        centerY: bounds.centerY,
        directionDeg: shaderEl.direction_deg,
        spatialFreq: bounds.spatialFreq,
        boxHalfX: bounds.boxHalfX,
        boxHalfY: bounds.boxHalfY,
      });
    }
  }, [
    activeShaderBlock,
    compiledCells,
    dragState,
    gizmoAutoFit,
    selectedFixtureIds,
    selectedScene?.target_group,
    showState.groups,
    showState.patch,
  ]);

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (
      e.button === 1 ||
      (e.button === 0 && (e.altKey || spacePressedRef.current))
    ) {
      e.preventDefault();
      setDragState({
        mode: "pan",
        startClient: { x: e.clientX, y: e.clientY },
        startPan: { ...pan },
      });
      e.currentTarget.setPointerCapture?.(e.pointerId);
      return;
    }

    const pos = toNormalizedCanvasPos(e);

    if (shaderGizmoActive && activeShaderBlock) {
      const scaleHandleX = gizmoState.centerX + gizmoState.boxHalfX;
      const scaleHandleY = gizmoState.centerY + gizmoState.boxHalfY;
      const angRad = (gizmoState.directionDeg * Math.PI) / 180;
      const unitCanvas = Math.min(CANVAS_WIDTH, CANVAS_HEIGHT) * zoom * VIEW_FIT;
      const angHandleX =
        gizmoState.centerX + (Math.cos(angRad) * 42) / unitCanvas;
      const angHandleY =
        gizmoState.centerY + (Math.sin(angRad) * 42) / unitCanvas;

      const beginGizmoDrag = (
        mode:
          | "shader_scale"
          | "shader_scale_x"
          | "shader_scale_y"
          | "shader_angle"
          | "shader_center",
        disableAutoFit: boolean,
      ) => {
        if (disableAutoFit) setGizmoAutoFit(false);
        gizmoDragSeqRef.current += 1;
        gizmoDragCoalesceKeyRef.current = `gizmo:${activeShaderBlock?.id ?? "shader"}:${mode}:${gizmoDragSeqRef.current}`;
        setDragState({ mode });
        e.currentTarget.setPointerCapture?.(e.pointerId);
      };

      if (Math.hypot(scaleHandleX - pos.x, scaleHandleY - pos.y) < 0.05) {
        beginGizmoDrag("shader_scale", true);
        return;
      }
      if (Math.hypot(scaleHandleX - pos.x, gizmoState.centerY - pos.y) < 0.05) {
        beginGizmoDrag("shader_scale_x", true);
        return;
      }
      if (Math.hypot(gizmoState.centerX - pos.x, scaleHandleY - pos.y) < 0.05) {
        beginGizmoDrag("shader_scale_y", true);
        return;
      }
      if (Math.hypot(angHandleX - pos.x, angHandleY - pos.y) < 0.05) {
        beginGizmoDrag("shader_angle", false);
        return;
      }
      if (
        Math.hypot(gizmoState.centerX - pos.x, gizmoState.centerY - pos.y) <
        0.06
      ) {
        beginGizmoDrag("shader_center", true);
        return;
      }
    }

    if (selectionMode === "cells") {
      let closestCellIdx: number | null = null;
      let bestCellDist = 0.045;
      compiledCells.forEach((cell, idx) => {
        const dist = Math.hypot(
          cell.canvas_xy[0] - pos.x,
          cell.canvas_xy[1] - pos.y,
        );
        if (dist < bestCellDist) {
          bestCellDist = dist;
          closestCellIdx = idx;
        }
      });
      if (closestCellIdx !== null) {
        const additive = e.shiftKey || e.ctrlKey || e.metaKey;
        toggleCellSelection(closestCellIdx, additive);
      } else {
        setDragState({ mode: "marquee", startPos: pos });
        setMarqueeRect({ x0: pos.x, y0: pos.y, x1: pos.x, y1: pos.y });
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      return;
    }

    if (selectedFixture) {
      const rad = (selectedFixture.grid_pos.rotation * Math.PI) / 180;
      const handleNormR = getFixtureRotationHandleRadius(
        selectedFixture.id,
        selectedFixture.grid_pos,
        compiledCells,
      );
      const hx =
        selectedFixture.grid_pos.x + Math.cos(rad) * handleNormR;
      const hy =
        selectedFixture.grid_pos.y + Math.sin(rad) * handleNormR;
      const rect = getCanvasContentRect(e.currentTarget);
      const unit = Math.max(1, Math.min(rect.width, rect.height) * zoom * VIEW_FIT);
      const hitRadius = Math.max(0.032, 12 / unit);
      if (Math.hypot(hx - pos.x, hy - pos.y) < hitRadius) {
        setDragState({
          fixtureId: selectedFixture.id,
          mode: "rotate",
          startPos: pos,
          initialGridPositions: {
            [selectedFixture.id]: { ...selectedFixture.grid_pos },
          },
        });
        e.currentTarget.setPointerCapture?.(e.pointerId);
        return;
      }
    }

    let closestId: string | null = null;
    let bestDist = 0.09;

    for (const fx of showState.patch) {
      const dist = Math.hypot(fx.grid_pos.x - pos.x, fx.grid_pos.y - pos.y);
      if (dist < bestDist) {
        bestDist = dist;
        closestId = fx.id;
      }
    }
    if (!closestId) {
      for (const cell of compiledCells) {
        const dist = Math.hypot(
          cell.canvas_xy[0] - pos.x,
          cell.canvas_xy[1] - pos.y,
        );
        if (dist < bestDist) {
          bestDist = dist;
          closestId = cell.fixture_id;
        }
      }
    }

    if (closestId) {
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      const moveIds =
        !additive && selectedFixtureSet.has(closestId) && selectedFixtureSet.size > 1
          ? Array.from(selectedFixtureSet)
          : additive
            ? Array.from(new Set([...selectedFixtureIds, closestId]))
            : [closestId];
      if (!(!additive && selectedFixtureSet.has(closestId) && selectedFixtureSet.size > 1)) {
        toggleSelectFixtureInstance(closestId, additive);
      }
      const initialGridPositions: Record<string, GridPos> = {};
      for (const fx of showState.patch) {
        if (moveIds.includes(fx.id)) {
          initialGridPositions[fx.id] = { ...fx.grid_pos };
        }
      }
      setDragState({
        fixtureId: closestId,
        mode: "move",
        startPos: pos,
        initialGridPositions,
      });
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } else {
      if (!(e.shiftKey || e.ctrlKey || e.metaKey)) {
        // Clicking empty canvas deselects (#36); marquee drag re-selects on move.
        setSelectedFixtureIds([]);
        setSelectedCellIndices([]);
      }
      setDragState({ mode: "marquee", startPos: pos });
      setMarqueeRect({ x0: pos.x, y0: pos.y, x1: pos.x, y1: pos.y });
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!dragState) return;

    if (dragState.mode === "pan") {
      const rect = getCanvasContentRect(e.currentTarget);
      if (rect.width > 0 && rect.height > 0) {
        const unit = Math.min(rect.width, rect.height) * zoom * VIEW_FIT;
        const dxNorm = (e.clientX - dragState.startClient.x) / unit;
        const dyNorm = (e.clientY - dragState.startClient.y) / unit;
        setPan({
          x: Number((dragState.startPan.x - dxNorm).toFixed(3)),
          y: Number((dragState.startPan.y - dyNorm).toFixed(3)),
        });
      }
      return;
    }

    const pos = toNormalizedCanvasPos(e);

    if (dragState.mode === "marquee") {
      const rect = {
        x0: dragState.startPos.x,
        y0: dragState.startPos.y,
        x1: pos.x,
        y1: pos.y,
      };
      setMarqueeRect(rect);
      const minX = Math.min(rect.x0, rect.x1);
      const maxX = Math.max(rect.x0, rect.x1);
      const minY = Math.min(rect.y0, rect.y1);
      const maxY = Math.max(rect.y0, rect.y1);
      if (selectionMode === "cells") {
        const hitCells: number[] = [];
        compiledCells.forEach((cell, idx) => {
          if (
            cell.canvas_xy[0] >= minX &&
            cell.canvas_xy[0] <= maxX &&
            cell.canvas_xy[1] >= minY &&
            cell.canvas_xy[1] <= maxY
          ) {
            hitCells.push(idx);
          }
        });
        setSelectedCellIndices(hitCells);
        return;
      }
      const hitSet = new Set<string>();
      for (const fx of showState.patch) {
        if (
          fx.grid_pos.x >= minX &&
          fx.grid_pos.x <= maxX &&
          fx.grid_pos.y >= minY &&
          fx.grid_pos.y <= maxY
        ) {
          hitSet.add(fx.id);
        }
      }
      for (const cell of compiledCells) {
        if (
          cell.canvas_xy[0] >= minX &&
          cell.canvas_xy[0] <= maxX &&
          cell.canvas_xy[1] >= minY &&
          cell.canvas_xy[1] <= maxY
        ) {
          hitSet.add(cell.fixture_id);
        }
      }
      setSelectedFixtureIds(Array.from(hitSet));
      return;
    }

    if (dragState.mode === "shader_center") {
      commitShaderGizmoUpdate(
        {
          ...gizmoState,
          centerX: pos.x,
          centerY: pos.y,
        },
        gizmoDragCoalesceKeyRef.current ?? undefined,
      );
      return;
    }
    if (dragState.mode === "shader_angle") {
      const rawDeg =
        (Math.atan2(pos.y - gizmoState.centerY, pos.x - gizmoState.centerX) *
          180) /
        Math.PI;
      let deg = Math.round(((rawDeg % 360) + 360) % 360);
      for (const snap of [0, 45, 90, 135, 180, 225, 270, 315, 360]) {
        if (Math.abs(deg - snap) <= 5) {
          deg = snap % 360;
          break;
        }
      }
      commitShaderGizmoUpdate(
        { ...gizmoState, directionDeg: deg },
        gizmoDragCoalesceKeyRef.current ?? undefined,
      );
      return;
    }
    if (dragState.mode === "shader_scale") {
      const rawX = Math.abs(pos.x - gizmoState.centerX);
      const rawY = Math.abs(pos.y - gizmoState.centerY);
      const nextX = Number(
        (Number.isFinite(rawX) ? Math.max(0.05, rawX) : 0.2).toFixed(3),
      );
      const nextY = Number(
        (Number.isFinite(rawY) ? Math.max(0.05, rawY) : 0.2).toFixed(3),
      );
      commitShaderGizmoUpdate(
        {
          ...gizmoState,
          boxHalfX: nextX,
          boxHalfY: nextY,
        },
        gizmoDragCoalesceKeyRef.current ?? undefined,
      );
      return;
    }
    if (dragState.mode === "shader_scale_x") {
      const rawX = Math.abs(pos.x - gizmoState.centerX);
      const nextX = Number(
        (Number.isFinite(rawX) ? Math.max(0.05, rawX) : 0.2).toFixed(3),
      );
      commitShaderGizmoUpdate(
        { ...gizmoState, boxHalfX: nextX },
        gizmoDragCoalesceKeyRef.current ?? undefined,
      );
      return;
    }
    if (dragState.mode === "shader_scale_y") {
      const rawY = Math.abs(pos.y - gizmoState.centerY);
      const nextY = Number(
        (Number.isFinite(rawY) ? Math.max(0.05, rawY) : 0.2).toFixed(3),
      );
      commitShaderGizmoUpdate(
        { ...gizmoState, boxHalfY: nextY },
        gizmoDragCoalesceKeyRef.current ?? undefined,
      );
      return;
    }

    if (!("fixtureId" in dragState)) return;
    const fxId = dragState.fixtureId;
    const initPos = dragState.initialGridPositions[fxId];
    if (!initPos) return;

    const scheduleRafRender = () => {
      if (rafIdRef.current !== null) return;
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        setDragRenderTick((t) => t + 1);
      });
    };

    if (dragState.mode === "rotate") {
      const rawDeg =
        (Math.atan2(pos.y - initPos.y, pos.x - initPos.x) * 180) / Math.PI;
      const unwrappedDeg = ((rawDeg % 360) + 360) % 360;
      const normalizedDeg = snapToGrid
        ? Number(((Math.round(unwrappedDeg / 22.5) * 22.5) % 360).toFixed(1))
        : Math.round(unwrappedDeg);
      dragOverridesRef.current[fxId] = {
        ...initPos,
        rotation: normalizedDeg,
      };
      scheduleRafRender();
      return;
    }

    const dx = pos.x - dragState.startPos.x;
    const dy = pos.y - dragState.startPos.y;
    const snapVal = (v: number) =>
      snapToGrid ? Number((Math.round(v / snapStep) * snapStep).toFixed(3)) : Number(v.toFixed(3));

    for (const [id, basePos] of Object.entries(dragState.initialGridPositions)) {
      dragOverridesRef.current[id] = {
        ...basePos,
        x: snapVal(basePos.x + dx),
        y: snapVal(basePos.y + dy),
      };
    }
    scheduleRafRender();
  };

  const handlePointerUp = () => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    const pending = dragOverridesRef.current;
    const entries = Object.entries(pending);
    dragOverridesRef.current = {};
    if (entries.length > 0) {
      const multi = entries.length > 1;
      for (const [fxId, nextPos] of entries) {
        void updateFixtureGridPos(
          fxId,
          nextPos,
          multi ? "grid_multi" : `grid_${fxId}`,
        );
      }
      setDragRenderTick((t) => t + 1);
    }
    gizmoDragCoalesceKeyRef.current = null;
    setDragState(null);
    setMarqueeRect(null);
  };

  const updateGridField = (patch: Partial<GridPos>) => {
    if (!selectedFixture) return;
    void updateFixtureGridPos(
      selectedFixture.id,
      { ...selectedFixture.grid_pos, ...patch },
      `grid_${selectedFixture.id}`,
    );
  };

  const resetRotationAndScale = () => {
    if (!selectedFixture) return;
    void updateFixtureGridPos(
      selectedFixture.id,
      {
        ...selectedFixture.grid_pos,
        rotation: 0,
        scale_x: 0.3,
        scale_y: 0.05,
      },
      `grid_reset_${selectedFixture.id}`,
    );
  };

  const orderPreviewItems = useMemo(() => {
    const trimmed = targetRefInput.trim();
    const colonIdx = trimmed.indexOf(":");
    const targetFixtureId =
      colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx).trim();
    const matchedFixture = showState.patch.find(
      (f) => f.id === targetFixtureId,
    );
    if (!matchedFixture) return { fixture: null, items: [] };

    const detail = fixtureDetailsCache[matchedFixture.profile];
    const mode = detail?.expanded_modes.find(
      (m) => m.name === matchedFixture.mode,
    );
    const cellCount = mode?.cells.length ?? 1;
    const indices = expandTargetRange(trimmed, cellCount);
    return {
      fixture: matchedFixture,
      items: indices.map((cellIndex, orderIdx) => ({
        orderIdx,
        cellIndex,
        u: computeOrderU(orderRule, orderIdx, indices.length),
      })),
    };
  }, [fixtureDetailsCache, orderRule, showState.patch, targetRefInput]);

  const selectionCountForGroup =
    selectedFixtureIds.length ||
    selectedCellIndices.length ||
    (selectedFixture ? 1 : 0);

  return (
    <div className="h-full min-h-0 flex flex-col">
      <section className="h-full min-h-0 bg-slate-dark border border-steel rounded p-1.5 flex flex-col gap-1.5">
        {/* Slim Daslight 2D View Top Toolbar — wraps cleanly without clipping 2D View or popovers */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-1 bg-slate border border-steel/70 rounded px-1.5 py-1">
          <div className="flex items-center gap-1 shrink-0">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-frost whitespace-nowrap">
              2D View
            </span>
            <div className="h-6 inline-flex items-center gap-0.5 bg-ink border border-steel rounded px-1 font-mono text-[10px]">
              <button
                type="button"
                data-testid="grid-zoom-out"
                onClick={() =>
                  setZoom((z) => {
                    const step = z > 4 ? 1.0 : z > 2 ? 0.5 : 0.25;
                    return Math.max(0.15, Number((z - step).toFixed(2)));
                  })
                }
                title="Zoom Out"
                className="h-5 w-5 inline-flex items-center justify-center text-mist hover:text-ember"
              >
                <ZoomOut className="w-3 h-3" />
              </button>
              <button
                type="button"
                data-testid="grid-zoom-reset"
                onClick={() => {
                  setZoom(1.0);
                  setPan({ x: 0, y: 0 });
                }}
                title="Reset Zoom & Pan (100%)"
                className="h-5 inline-flex items-center justify-center px-1 text-frost hover:text-ember min-w-[38px] text-center"
              >
                <span data-testid="grid-zoom-value">
                  {Math.round(zoom * 100)}%
                </span>
              </button>
              <button
                type="button"
                data-testid="grid-zoom-in"
                onClick={() =>
                  setZoom((z) => {
                    const step = z >= 4 ? 1.0 : z >= 2 ? 0.5 : 0.25;
                    return Math.min(12.0, Number((z + step).toFixed(2)));
                  })
                }
                title="Zoom In"
                className="h-5 w-5 inline-flex items-center justify-center text-mist hover:text-ember"
              >
                <ZoomIn className="w-3 h-3" />
              </button>
            </div>
            <HelpTooltip text="Fit all patched fixtures into the 2D viewer.">
              <button
                type="button"
                data-testid="grid-fit-all-btn"
                onClick={() => fitAllFixtures()}
                title="Fit All Fixtures"
                className="h-6 inline-flex items-center justify-center gap-1 px-1.5 rounded border border-steel bg-ink font-mono text-[10px] text-mist hover:border-ember hover:text-frost transition-colors whitespace-nowrap"
              >
                <Maximize2 className="w-3 h-3 text-ember" />
                <span>Fit All</span>
              </button>
            </HelpTooltip>
            {activeGroupObj && (
              <span
                data-testid="grid-active-group-badge"
                className="h-6 inline-flex items-center px-2 rounded border border-plum bg-plum/20 font-mono text-[10px] font-semibold text-frost whitespace-nowrap"
              >
                GROUP: {activeGroupObj.name} ({activeGroupFixtureIds.size} /{" "}
                {showState.patch.length})
              </span>
            )}
            <HelpTooltip text="Show or hide fixture selection list and pixel pattern tools.">
              <button
                type="button"
                data-testid="grid-toggle-selection-panels"
                aria-pressed={showSelectionPanels}
                onClick={() => setShowSelectionPanels((v) => !v)}
                className={`h-6 inline-flex items-center justify-center px-2 rounded border font-mono text-[10px] transition-colors ${
                  showSelectionPanels
                    ? "bg-plum/25 border-plum text-frost font-semibold"
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                Select
              </button>
            </HelpTooltip>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Selection Mode: Whole Fixtures vs Individual Cells */}
            <HelpTooltip text="Fixtures mode selects & moves whole fixtures; Cells mode clicks or marquees individual segments for partial-fixture groups.">
              <div className="h-6 inline-flex items-center gap-0.5 bg-ink border border-steel rounded px-0.5 font-mono text-[10px]">
                <button
                  type="button"
                  data-testid="grid-select-mode-fixtures"
                  aria-pressed={selectionMode === "fixtures"}
                  onClick={() => setSelectionMode("fixtures")}
                  className={`h-5 inline-flex items-center justify-center px-1.5 rounded transition-colors ${
                    selectionMode === "fixtures"
                      ? "bg-ember text-frost font-semibold"
                      : "text-fog hover:text-mist"
                  }`}
                >
                  Fixtures
                </button>
                <button
                  type="button"
                  data-testid="grid-select-mode-cells"
                  aria-pressed={selectionMode === "cells"}
                  onClick={() => setSelectionMode("cells")}
                  className={`h-5 inline-flex items-center justify-center px-1.5 rounded transition-colors ${
                    selectionMode === "cells"
                      ? "bg-plum text-frost font-semibold"
                      : "text-fog hover:text-mist"
                  }`}
                >
                  Cells
                </button>
              </div>
            </HelpTooltip>

            <HelpTooltip text="Clear all selected fixtures, cells, group filters, and pattern selections on the 2D grid.">
              <button
                type="button"
                data-testid="grid-toolbar-clear-selection-btn"
                disabled={
                  selectedFixtureIds.length === 0 &&
                  selectedFixtureInstanceId === null &&
                  selectedCellIndices.length === 0 &&
                  activeGroupFilterId === "all"
                }
                onClick={() => {
                  clearSelections();
                  if (activeGroupFilterId !== "all") {
                    setActiveGroupFilterId("all");
                  }
                }}
                className="h-6 inline-flex items-center justify-center px-2 rounded border border-steel bg-ink font-mono text-[10px] text-mist hover:border-ember hover:text-frost disabled:opacity-40 transition-colors"
              >
                Clear
              </button>
            </HelpTooltip>

            <div className="flex items-center gap-0.5">
              <HelpTooltip
                text={`Snap fixtures to ${Math.round(snapStep * 1000) / 10}% grid when dragging`}
              >
                <button
                  type="button"
                  data-testid="toggle-2d-snap-grid"
                  aria-pressed={snapToGrid}
                  onClick={() => setSnapToGrid((v) => !v)}
                  className={`h-6 inline-flex items-center justify-center gap-1 px-1.5 rounded border font-mono text-[10px] transition-colors ${
                    snapToGrid
                      ? "bg-cobalt/30 border-cobalt text-frost font-semibold"
                      : "bg-ink border-steel text-fog hover:text-mist"
                  }`}
                >
                  <Magnet className="w-3 h-3" />
                  <span>Snap</span>
                </button>
              </HelpTooltip>
              <select
                aria-label="Grid Snap Size"
                data-testid="grid-snap-step-select"
                value={snapStep}
                onChange={(e) => setSnapStep(Number(e.target.value))}
                disabled={!snapToGrid}
                title="Grid snap & visual grid spacing (% of stage)"
                className="h-6 bg-ink border border-steel rounded px-1 font-mono text-[10px] text-frost disabled:opacity-40"
              >
                {GRID_SNAP_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <HelpTooltip text="Toggle 2D Shader FX Gizmo overlay for spatial mappings.">
              <button
                type="button"
                data-testid="toggle-2d-shader-gizmo"
                aria-pressed={shaderGizmoActive}
                onClick={() => setShaderGizmoActive(!shaderGizmoActive)}
                className={`h-6 inline-flex items-center justify-center gap-1 px-1.5 rounded border font-mono text-[10px] transition-colors ${
                  shaderGizmoActive
                    ? "bg-plum/30 border-plum text-frost font-semibold"
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                <Crosshair className="w-3 h-3" />
                <span>FX</span>
              </button>
            </HelpTooltip>

            {showState.patch.length > 0 && (
              <div className="relative">
                <HelpTooltip text="Quick-Arrange selected (or all) fixtures in one atomic Undo step">
                  <button
                    type="button"
                    data-testid="grid-quick-arrange-btn"
                    aria-expanded={arrangeMenuOpen}
                    onClick={() => setArrangeMenuOpen((v) => !v)}
                    className={`h-6 inline-flex items-center justify-center gap-1 px-1.5 rounded border font-mono text-[10px] transition-colors ${
                      arrangeMenuOpen
                        ? "bg-slate border-ember text-frost"
                        : "bg-ink border-steel text-mist hover:border-fog"
                    }`}
                  >
                    <LayoutGrid className="w-3 h-3" />
                    <span>Arrange</span>
                  </button>
                </HelpTooltip>
                {arrangeMenuOpen && (
                  <div
                    data-testid="grid-quick-arrange-menu"
                    className="absolute right-0 top-7 z-30 bg-slate-dark border border-steel rounded shadow-xl p-1 flex flex-col gap-0.5 min-w-[130px] font-mono text-[10px]"
                  >
                    {(
                      [
                        { id: "line_h", label: "Line H" },
                        { id: "line_v", label: "Line V" },
                        { id: "arc", label: "Arc / Circle" },
                        { id: "grid", label: "Grid" },
                        { id: "distribute", label: "Distribute Evenly" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`grid-arrange-${opt.id}`}
                        onClick={() => handleQuickArrange(opt.id)}
                        className="h-6 px-2 rounded text-left text-mist hover:bg-ink hover:text-frost inline-flex items-center"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {!hideUndoRedo && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={() => void undoShow()}
                  className="h-6 inline-flex items-center justify-center gap-1 px-2 rounded bg-ink border border-steel text-[10px] text-mist hover:border-ember disabled:opacity-40"
                >
                  <Undo2 className="w-3 h-3" />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={() => void redoShow()}
                  className="h-6 inline-flex items-center justify-center gap-1 px-2 rounded bg-ink border border-steel text-[10px] text-mist hover:border-ember disabled:opacity-40"
                >
                  <Redo2 className="w-3 h-3" />
                  <span>Redo</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Daslight 5 2D Grid Split: Optional Pattern Rail | Center Canvas | Optional SELECTIONS */}
        <div className="flex-1 min-h-0 flex gap-1.5 items-stretch">
          {/* Left Vertical Pixel Sub-Selection Rail */}
          {showSelectionPanels && (
            <ScrollArea className="w-9 shrink-0 bg-pitch border border-steel rounded py-1 px-0.5 flex flex-col items-center gap-1 font-mono text-[9px]">
              {PATTERN_FILTERS.map((f) => (
                <button
                  key={f.pattern}
                  type="button"
                  data-testid={`pattern-filter-${f.pattern}`}
                  onClick={() =>
                    applyCellSelectionPattern(f.pattern, activeGroupFilterId)
                  }
                  title={`Select ${f.label}`}
                  className="w-full py-1 rounded bg-ink border border-steel/70 text-mist hover:border-ember hover:text-frost text-center leading-none"
                >
                  {f.pattern === "shift_left"
                    ? "◂"
                    : f.pattern === "shift_right"
                      ? "▸"
                      : f.pattern === "invert"
                        ? "⇄"
                        : f.label}
                </button>
              ))}
              <button
                type="button"
                data-testid="pattern-filter-none"
                onClick={() =>
                  applyCellSelectionPattern("none", activeGroupFilterId)
                }
                title="Clear pixel pattern selection"
                className="w-full py-1 rounded bg-ink border border-steel/70 text-fog hover:border-signal hover:text-frost text-center leading-none mt-auto"
              >
                None
              </button>
            </ScrollArea>
          )}

          {/* Center 2D Grid Canvas */}
          <div className="flex-1 min-w-0 min-h-0 relative bg-void border border-steel rounded overflow-hidden flex items-center justify-center p-1">
            {studioBlindMode && (
              <div
                data-testid="grid-blind-preview-banner"
                className="absolute top-1.5 left-1/2 -translate-x-1/2 z-20 px-2.5 py-0.5 rounded border border-ember bg-void/90 text-frost font-mono text-[10px] font-semibold tracking-wider uppercase pointer-events-none shadow"
              >
                BLIND PREVIEW · LIVE DMX UNCHANGED
              </div>
            )}
            <canvas
              ref={canvasRef}
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              data-testid="fixture-grid-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className="w-full h-full object-contain cursor-crosshair"
            />
          </div>

          {/* Right SELECTIONS Sidebar */}
          {showSelectionPanels && (
            <div
              data-testid="selections-grouping-sidebar"
              className="w-44 sm:w-48 shrink-0 bg-pitch border border-steel rounded p-1.5 flex flex-col justify-between gap-1.5 min-h-0"
            >
            <div className="flex-1 min-h-0 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-1 border-b border-steel/60 pb-1 shrink-0">
                <span className="font-mono text-[10px] font-bold uppercase text-frost">
                  SELECTIONS
                </span>
                <div className="flex items-center gap-1 font-mono text-[9px]">
                  <button
                    type="button"
                    data-testid="select-all-fixtures-btn"
                    onClick={() =>
                      setSelectedFixtureIds(showState.patch.map((f) => f.id))
                    }
                    className="h-5 inline-flex items-center justify-center px-1.5 rounded bg-ink border border-steel text-mist hover:border-cobalt"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    data-testid="clear-fixture-selection-btn"
                    onClick={() => clearSelections()}
                    title="Clear all selected fixtures and pixel/pattern selections"
                    className="h-5 inline-flex items-center justify-center px-1.5 rounded bg-ink border border-steel text-fog hover:text-mist"
                  >
                    Clr
                  </button>
                </div>
              </div>

              <ScrollArea className="flex-1 min-h-0 flex flex-col gap-1">
                {showState.groups.length > 0 && (
                  <div className="flex flex-col gap-0.5 pb-1 mb-1 border-b border-steel/60">
                    <span className="font-mono text-[9px] uppercase text-fog px-0.5">
                      Groups
                    </span>
                    {showState.groups.map((grp) => (
                      <button
                        key={grp.id}
                        type="button"
                        data-testid={`grid-select-group-${grp.id}`}
                        onClick={() => {
                          const fxIds = Array.from(
                            new Set(
                              grp.targets
                                .map((t) => t.split(":")[0])
                                .filter(Boolean),
                            ),
                          );
                          setSelectedFixtureIds(fxIds);
                        }}
                        className="px-1.5 py-0.5 rounded border border-plum/50 bg-plum/10 hover:bg-plum/25 text-left font-mono text-[10px] text-frost truncate"
                      >
                        {grp.name}
                      </button>
                    ))}
                  </div>
                )}
                {showState.patch.length === 0 ? (
                  <span className="font-mono text-[10px] text-fog py-4 text-center">
                    No fixtures patched
                  </span>
                ) : (
                  showState.patch.map((fx) => {
                    const isChecked =
                      selectedFixtureSet.has(fx.id) ||
                      (selectedFixtureSet.size === 0 &&
                        selectedFixture?.id === fx.id);
                    const isAffectedByScene = sceneAffected.fixtureIds.has(
                      fx.id,
                    );
                    return (
                      <button
                        key={fx.id}
                        type="button"
                        data-testid={`toggle-select-fixture-${fx.id}`}
                        aria-pressed={isChecked}
                        onClick={() => toggleSelectFixtureInstance(fx.id, true)}
                        title={
                          isAffectedByScene && selectedScene
                            ? `Affected by scene: ${selectedScene.name}`
                            : fx.name
                        }
                        className={`flex items-center justify-between gap-1 px-1.5 py-1 rounded border font-mono text-[11px] text-left transition-colors ${
                          isChecked
                            ? "bg-ember/20 border-ember text-frost font-semibold"
                            : "bg-ink border-steel text-mist hover:border-fog"
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span
                            data-testid={`scene-affected-dot-${fx.id}`}
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              isAffectedByScene
                                ? "bg-pine"
                                : "bg-steel/50"
                            }`}
                          />
                          <span className="truncate">{fx.name}</span>
                        </span>
                        <span className="text-[9px] text-fog shrink-0">
                          {isChecked ? "✓" : fx.id}
                        </span>
                      </button>
                    );
                  })
                )}
              </ScrollArea>
            </div>

            {/* Compact Footer: Save Selection as Group */}
            <div className="shrink-0 flex items-center gap-1 border-t border-steel/60 pt-1">
              <input
                aria-label="Quick Selection Group Name"
                type="text"
                value={quickGroupName}
                onChange={(e) => setQuickGroupName(e.target.value)}
                placeholder="Group..."
                className="h-7 w-full min-w-0 bg-ink border border-steel rounded px-2 text-[11px] font-sans text-frost"
              />
              <button
                type="button"
                data-testid="create-group-from-fixtures-btn"
                disabled={showState.patch.length === 0}
                onClick={() => {
                  const nameToCreate = quickGroupName.trim() || "Stage Group";
                  void createGroupFromSelectedFixtures(nameToCreate);
                  setQuickGroupName("");
                }}
                title={
                  selectedCellIndices.length > 0
                    ? `Save ${selectedCellIndices.length} selected cell(s) as Group`
                    : `Save Selection (${selectionCountForGroup}) as Group`
                }
                className="h-7 min-w-[28px] px-2 rounded bg-ember hover:bg-burnt text-frost disabled:opacity-40 shrink-0 inline-flex items-center justify-center gap-0.5 font-mono text-[10px]"
              >
                <Plus className="w-3.5 h-3.5" />
                {selectedCellIndices.length > 0 && (
                  <span data-testid="selected-cells-group-badge">
                    {selectedCellIndices.length}c
                  </span>
                )}
              </button>
            </div>
          </div>
          )}
        </div>

        {/* Fixed-Height Footer Bar: Fixture Transform, Locate & 2D Shader Gizmo Fit (zero canvas layout shift) */}
        <div
          data-testid="grid-bottom-status-bar"
          className="shrink-0 h-7 flex items-center justify-between gap-2 bg-slate border border-steel/70 rounded px-2 font-mono text-[10px] overflow-x-auto"
        >
          <div className="flex items-center gap-1.5 min-w-0 shrink-0">
            {selectedFixture ? (
              <div
                data-testid="grid-inline-transform-controls"
                className="flex items-center gap-1.5"
              >
                <span
                  data-testid="selected-fixture-banner"
                  className="text-ember font-semibold max-w-[140px] truncate"
                  title={`${selectedFixture.name} (${selectedFixture.id})`}
                >
                  {selectedFixture.name} ({selectedFixture.id})
                </span>
                <label className="flex items-center gap-0.5 text-fog">
                  <span>X</span>
                  <input
                    id="grid-x"
                    aria-label="Grid X"
                    type="number"
                    min={-4}
                    max={5}
                    step={0.01}
                    value={selectedFixture.grid_pos.x}
                    onChange={(e) =>
                      updateGridField({
                        x: Number((Number(e.target.value) || 0).toFixed(3)),
                      })
                    }
                    className="w-14 bg-pitch border border-steel rounded px-1 py-0.2 text-[10px] text-frost"
                  />
                </label>
                <label className="flex items-center gap-0.5 text-fog">
                  <span>Y</span>
                  <input
                    id="grid-y"
                    aria-label="Grid Y"
                    type="number"
                    min={-4}
                    max={5}
                    step={0.01}
                    value={selectedFixture.grid_pos.y}
                    onChange={(e) =>
                      updateGridField({
                        y: Number((Number(e.target.value) || 0).toFixed(3)),
                      })
                    }
                    className="w-14 bg-pitch border border-steel rounded px-1 py-0.2 text-[10px] text-frost"
                  />
                </label>
                <label className="flex items-center gap-0.5 text-fog">
                  <span>R</span>
                  <input
                    id="grid-rotation"
                    aria-label="Grid Rotation"
                    type="number"
                    min={0}
                    max={360}
                    step={1}
                    value={selectedFixture.grid_pos.rotation}
                    onChange={(e) =>
                      updateGridField({
                        rotation: Number(e.target.value) || 0,
                      })
                    }
                    className="w-11 bg-pitch border border-steel rounded px-1 py-0.2 text-[10px] text-frost"
                  />
                </label>
                <button
                  type="button"
                  aria-label="Rotate 90 Degrees"
                  title="Rotate +90°"
                  onClick={() =>
                    updateGridField({
                      rotation:
                        (((selectedFixture.grid_pos.rotation + 90) % 360) +
                          360) %
                        360,
                    })
                  }
                  className="h-5 w-5 inline-flex items-center justify-center rounded bg-pitch border border-steel text-mist hover:border-ember"
                >
                  <RotateCw className="w-3 h-3 text-ember" />
                </button>
                <button
                  type="button"
                  data-testid="reset-rotation-scale-btn"
                  aria-label="Reset Rotation and Scale"
                  title="Reset Rotation & Scale"
                  onClick={resetRotationAndScale}
                  className="h-5 w-5 inline-flex items-center justify-center rounded bg-pitch border border-steel text-mist hover:border-ember"
                >
                  <RotateCcw className="w-3 h-3 text-ember" />
                </button>
              </div>
            ) : (
              <span className="text-fog truncate">
                {showState.patch.length} fixtures · {compiledCells.length} cells
              </span>
            )}

            {(selectedFixture || identifiedFixtureId) && (
              <HelpTooltip text="Hold to Locate (100% open white). Shift+Click to latch Locate ON.">
                <button
                  type="button"
                  data-testid="grid-locate-fixture-btn"
                  aria-pressed={Boolean(
                    selectedFixture &&
                      identifiedFixtureId === selectedFixture.id,
                  )}
                  onPointerDown={(e) => {
                    const targetId = selectedFixture?.id ?? null;
                    if (!targetId || e.shiftKey) return;
                    momentaryLocateRef.current = targetId;
                    momentaryLocateConsumedRef.current = true;
                    void setIdentifiedFixture(targetId);
                  }}
                  onPointerUp={() => {
                    if (momentaryLocateRef.current) {
                      momentaryLocateRef.current = null;
                      void setIdentifiedFixture(null);
                    }
                  }}
                  onPointerLeave={() => {
                    if (momentaryLocateRef.current) {
                      momentaryLocateRef.current = null;
                      void setIdentifiedFixture(null);
                    }
                  }}
                  onPointerCancel={() => {
                    if (momentaryLocateRef.current) {
                      momentaryLocateRef.current = null;
                      void setIdentifiedFixture(null);
                    }
                  }}
                  onClick={(e) => {
                    const targetId = selectedFixture?.id ?? null;
                    if (momentaryLocateConsumedRef.current && !e.shiftKey) {
                      momentaryLocateConsumedRef.current = false;
                      return;
                    }
                    momentaryLocateConsumedRef.current = false;
                    if (
                      identifiedFixtureId &&
                      (!targetId || identifiedFixtureId === targetId)
                    ) {
                      void setIdentifiedFixture(null);
                    } else if (targetId) {
                      void setIdentifiedFixture(targetId);
                    }
                  }}
                  className={`h-5 inline-flex items-center justify-center gap-1 px-1.5 rounded border font-mono text-[10px] transition-colors ${
                    identifiedFixtureId
                      ? "bg-frost border-frost text-void font-semibold"
                      : "bg-ink border-steel text-mist hover:border-frost"
                  }`}
                >
                  <Sun className="w-3 h-3" />
                  <span>{identifiedFixtureId ? "Locating" : "Locate"}</span>
                </button>
              </HelpTooltip>
            )}
          </div>

          {activeShaderBlock && (
            <div className="flex items-center gap-1 shrink-0">
              <span className="text-fog hidden sm:inline">Gizmo</span>
              <HelpTooltip text="Fit 2D shader gizmo center and size to the scene's targeted fixtures or cells.">
                <button
                  type="button"
                  data-testid="gizmo-fit-btn"
                  onClick={fitActiveGizmoToTargets}
                  className="h-5 inline-flex items-center justify-center px-1.5 rounded border border-cobalt bg-cobalt/20 hover:bg-cobalt/35 font-mono text-[10px] text-frost font-semibold transition-colors"
                >
                  Fit
                </button>
              </HelpTooltip>
              <HelpTooltip text="Auto-Fit: refit the 2D shader gizmo whenever targeted fixtures move or rotate. Pauses automatically if you drag gizmo handles manually.">
                <button
                  type="button"
                  data-testid="gizmo-autofit-toggle"
                  aria-pressed={gizmoAutoFit}
                  onClick={() => setGizmoAutoFit(!gizmoAutoFit)}
                  className={`h-5 inline-flex items-center justify-center px-1.5 rounded border font-mono text-[10px] transition-colors ${
                    gizmoAutoFit
                      ? "bg-plum/25 border-plum text-frost font-semibold"
                      : "bg-ink border-steel text-fog hover:text-mist"
                  }`}
                >
                  Auto
                </button>
              </HelpTooltip>
            </div>
          )}
        </div>
      </section>

      {/* Backward-Compatible Legacy Transform / 1D OrderRule Test Bridge */}
      <div className="sr-only">
        {selectedFixture && (
          <>
            <input
              aria-label="Grid Scale X"
              type="number"
              value={selectedFixture.grid_pos.scale_x}
              onChange={(e) =>
                updateGridField({
                  scale_x: Math.max(0.01, Number(e.target.value) || 0.01),
                })
              }
            />
            <input
              aria-label="Grid Scale Y"
              type="number"
              value={selectedFixture.grid_pos.scale_y}
              onChange={(e) =>
                updateGridField({
                  scale_y: Math.max(0.01, Number(e.target.value) || 0.01),
                })
              }
            />
          </>
        )}
        <select
          aria-label="Order Rule"
          value={orderRule}
          onChange={(e) => handleOrderChange(e.target.value as OrderRuleStr)}
        >
          <option value="linear">Linear</option>
          <option value="reverse">Reverse</option>
          <option value="center_out">Center Out</option>
          <option value="mirror">Mirror</option>
          <option value="odd_even">Odd Even</option>
          <option value="blocks(2)">Blocks (2)</option>
          <option value="blocks(4)">Blocks (4)</option>
        </select>
        <input
          aria-label="Target Reference"
          type="text"
          value={targetRefInput}
          onChange={(e) => {
            setHasCustomTargetRef(true);
            setTargetRefInput(e.target.value);
          }}
        />
        <div data-testid="order-rule-preview">
          {orderPreviewItems.items.map((item) => (
            <div key={`${item.orderIdx}-${item.cellIndex}`}>
              <span>Cell {item.cellIndex}</span>
              <span>u={item.u.toFixed(2)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
