import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  clampPriority,
  formatMidiBindingSummary,
  type LiveFaderDef,
  type LiveTabDef,
  type LiveTabItemDef,
} from "../../lib/liveControlLogic";
import {
  applyMoveOrSwap,
  canResizeTile,
  clampZoom,
  computeGridDimensions,
  createFaderTile,
  createLabelTile,
  createSceneTile,
  type DropPlacementResult,
  findNextFreeSlot,
  getEffectiveTileKind,
  getTileRect,
  LIVE_GRID_CELL_BASE_PX,
  LIVE_GRID_GAP_PX,
  resolveDropPlacement,
} from "../../lib/liveGridLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { ScrollArea } from "../ui";
import {
  LiveGridContextMenu,
  type LiveGridContextMenuState,
} from "./LiveGridContextMenu";
import {
  LIVE_PALETTE_DRAG_MIME,
  LiveGridEditPalette,
  type LivePaletteDragPayload,
} from "./LiveGridEditPalette";
import { LiveGridTileCard } from "./LiveGridTileCard";

export interface LiveGridPageViewProps {
  page: LiveTabDef;
  allPages: readonly LiveTabDef[];
  zoom: number;
  editMode: boolean;
  fohShowLock: boolean;
  keyMappingActive: boolean;
  midiMappingActive: boolean;
  onChangeZoom: (nextZoom: number) => void;
  onToggleEditMode: (next: boolean) => void;
  onCommitPage: (nextPage: LiveTabDef) => void;
  onSendItemToPage: (targetPageId: string, item: LiveTabItemDef) => void;
  onRequestNewFaderAt: (cell: { col: number; row: number } | null) => void;
  onEditFaderDef: (fader: LiveFaderDef) => void;
  onPopOutPage?: () => void;
  allowEditPalette?: boolean;
}

interface DragState {
  itemId: string;
  originCol: number;
  originRow: number;
  colSpan: number;
  rowSpan: number;
  startX: number;
  startY: number;
  started: boolean;
  placement: DropPlacementResult;
}

interface ResizeState {
  itemId: string;
  col: number;
  row: number;
  startColSpan: number;
  startRowSpan: number;
  nextColSpan: number;
  nextRowSpan: number;
  valid: boolean;
  startX: number;
  startY: number;
}

export function LiveGridPageView({
  page,
  allPages,
  zoom,
  editMode,
  fohShowLock,
  keyMappingActive,
  midiMappingActive,
  onChangeZoom,
  onToggleEditMode,
  onCommitPage,
  onSendItemToPage,
  onRequestNewFaderAt,
  onEditFaderDef,
  onPopOutPage,
  allowEditPalette = true,
}: LiveGridPageViewProps) {
  const showState = useTaktStore((s) => s.showState);
  const activeScenes = useTaktStore((s) => s.activeScenes);
  const flashSceneIds = useTaktStore((s) => s.flashSceneIds);
  const liveFaderValues = useTaktStore((s) => s.liveFaderValues);
  const midiLearnTarget = useTaktStore((s) => s.midiLearnTarget);
  const selectedMappingTarget = useTaktStore((s) => s.selectedMappingTarget);
  const setSelectedMappingTarget = useTaktStore(
    (s) => s.setSelectedMappingTarget,
  );
  const setMappingOverlayMode = useTaktStore((s) => s.setMappingOverlayMode);
  const setMidiLearnTarget = useTaktStore((s) => s.setMidiLearnTarget);
  const triggerScene = useTaktStore((s) => s.triggerScene);
  const releaseScene = useTaktStore((s) => s.releaseScene);
  const setLiveFader = useTaktStore((s) => s.setLiveFader);
  const upsertLiveFader = useTaktStore((s) => s.upsertLiveFader);

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [inlineLabelItemId, setInlineLabelItemId] = useState<string | null>(
    null,
  );
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [resizeState, setResizeState] = useState<ResizeState | null>(null);
  const [externalDropPreview, setExternalDropPreview] =
    useState<DropPlacementResult & { colSpan: number; rowSpan: number } | null>(
      null,
    );
  const [ctxMenu, setCtxMenu] = useState<LiveGridContextMenuState | null>(null);

  const gridRef = useRef<HTMLDivElement | null>(null);

  const cellPx = Math.round(LIVE_GRID_CELL_BASE_PX * zoom);
  const stepPx = cellPx + LIVE_GRID_GAP_PX;

  const activeSceneIdSet = useMemo(() => {
    const s = new Set<string>();
    for (const inst of activeScenes) {
      if (inst.release_t_sec === null || inst.release_t_sec === undefined) {
        s.add(inst.scene_id);
      }
    }
    return s;
  }, [activeScenes]);

  const sceneById = useMemo(() => {
    const m = new Map<string, (typeof showState.scenes)[number]>();
    for (const sc of showState.scenes) m.set(sc.id, sc);
    return m;
  }, [showState.scenes]);

  const faderById = useMemo(() => {
    const m = new Map<string, LiveFaderDef>();
    for (const f of showState.live_faders ?? []) m.set(f.id, f);
    return m;
  }, [showState.live_faders]);

  const sceneNames = useMemo(
    () => Object.fromEntries(showState.scenes.map((s) => [s.id, s.name])),
    [showState.scenes],
  );
  const groupNames = useMemo(
    () => Object.fromEntries(showState.groups.map((g) => [g.id, g.name])),
    [showState.groups],
  );

  const midiBySceneId = useMemo(() => {
    const map: Record<string, string> = {};
    for (const b of showState.midi_mappings ?? []) {
      if (b.target.type === "scene_trigger" && !map[b.target.scene_id]) {
        map[b.target.scene_id] = formatMidiBindingSummary(b);
      }
    }
    return map;
  }, [showState.midi_mappings]);

  const midiByFaderId = useMemo(() => {
    const map: Record<string, string> = {};
    for (const b of showState.midi_mappings ?? []) {
      if (b.target.type === "live_fader" && !map[b.target.fader_id]) {
        map[b.target.fader_id] = formatMidiBindingSummary(b);
      }
    }
    return map;
  }, [showState.midi_mappings]);

  const gridDims = useMemo(() => {
    const extra = editMode ? 3 : 2;
    const base = computeGridDimensions(page.items, extra, extra);
    if (dragState?.started) {
      return {
        cols: Math.max(base.cols, dragState.placement.col + dragState.colSpan + 2),
        rows: Math.max(base.rows, dragState.placement.row + dragState.rowSpan + 2),
      };
    }
    if (resizeState) {
      return {
        cols: Math.max(base.cols, resizeState.col + resizeState.nextColSpan + 2),
        rows: Math.max(base.rows, resizeState.row + resizeState.nextRowSpan + 2),
      };
    }
    return base;
  }, [page.items, editMode, dragState, resizeState]);

  const selectedItem = useMemo(
    () => page.items.find((it) => it.id === selectedItemId) ?? null,
    [page.items, selectedItemId],
  );

  useEffect(() => {
    if (!editMode) {
      setSelectedItemId(null);
      setInlineLabelItemId(null);
      setDragState(null);
      setResizeState(null);
    }
  }, [editMode]);

  useEffect(() => {
    setSelectedItemId(null);
    setInlineLabelItemId(null);
    setCtxMenu(null);
  }, [page.id]);

  // Unified Key Map binding + Edit Delete + Per-Page Perform Hotkey isolation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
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
      if (document.querySelector('[role="dialog"]')) return;

      // Key Learn Mode: bind per-page hotkey directly onto the selected scene tile
      if (keyMappingActive && selectedMappingTarget?.startsWith("tile:")) {
        const tileId = selectedMappingTarget.slice("tile:".length);
        const targetTile = page.items.find((it) => it.id === tileId);
        if (!targetTile) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") {
          setSelectedMappingTarget(null);
          return;
        }
        const nextHotkey =
          e.key === "Delete" || e.key === "Backspace"
            ? null
            : e.key.length === 1
              ? e.key.toUpperCase()
              : e.key;
        onCommitPage({
          ...page,
          items: page.items.map((it) =>
            it.id === tileId
              ? { ...it, hotkey: nextHotkey }
              : nextHotkey && it.hotkey?.toUpperCase() === nextHotkey.toUpperCase()
                ? { ...it, hotkey: null }
                : it,
          ),
        });
        setSelectedMappingTarget(null);
        return;
      }

      if (editMode && !fohShowLock) {
        if (
          (e.key === "Delete" || e.key === "Backspace") &&
          selectedItemId &&
          !inlineLabelItemId
        ) {
          e.preventDefault();
          onCommitPage({
            ...page,
            items: page.items.filter((it) => it.id !== selectedItemId),
          });
          setSelectedItemId(null);
        } else if (e.key === "Escape") {
          if (selectedItemId) setSelectedItemId(null);
          else onToggleEditMode(false);
        }
        return;
      }

      if (e.repeat || keyMappingActive || midiMappingActive) return;

      // Perform Mode: strict per-page scene hotkey isolation
      const pressed = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const matched = page.items.find(
        (it) =>
          getEffectiveTileKind(it) === "scene" &&
          it.hotkey &&
          it.hotkey.toUpperCase() === pressed,
      );
      if (!matched) return;
      const sc = sceneById.get(matched.scene_id);
      if (!sc) return;
      e.preventDefault();
      e.stopPropagation();
      const isFlash =
        matched.trigger_mode === "flash" ||
        (matched.trigger_mode === "inherit" &&
          (Boolean(sc.flash_mode) || Boolean(flashSceneIds[sc.id])));
      if (isFlash) {
        void triggerScene(sc.id);
      } else if (activeSceneIdSet.has(sc.id)) {
        void releaseScene(sc.id);
      } else {
        void triggerScene(sc.id);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (editMode || keyMappingActive || midiMappingActive) return;
      const pressed = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const matched = page.items.find(
        (it) =>
          getEffectiveTileKind(it) === "scene" &&
          it.hotkey &&
          it.hotkey.toUpperCase() === pressed,
      );
      if (!matched) return;
      const sc = sceneById.get(matched.scene_id);
      if (!sc) return;
      const isFlash =
        matched.trigger_mode === "flash" ||
        (matched.trigger_mode === "inherit" &&
          (Boolean(sc.flash_mode) || Boolean(flashSceneIds[sc.id])));
      if (isFlash) {
        void releaseScene(sc.id);
      }
    };

    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("keyup", onKeyUp, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("keyup", onKeyUp, { capture: true });
    };
  }, [
    activeSceneIdSet,
    editMode,
    fohShowLock,
    inlineLabelItemId,
    keyMappingActive,
    midiMappingActive,
    onCommitPage,
    onToggleEditMode,
    page,
    releaseScene,
    sceneById,
    selectedItemId,
    selectedMappingTarget,
    setMappingOverlayMode,
    setSelectedMappingTarget,
    triggerScene,
  ]);

  // Global pointer drag & resize tracking
  useEffect(() => {
    if (!dragState) return;
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      const started = dragState.started || Math.hypot(dx, dy) > 4;
      if (!started) return;
      const targetCol = Math.max(0, dragState.originCol + Math.round(dx / stepPx));
      const targetRow = Math.max(0, dragState.originRow + Math.round(dy / stepPx));
      const placement = resolveDropPlacement(
        page.items,
        dragState.itemId,
        targetCol,
        targetRow,
        dragState.colSpan,
        dragState.rowSpan,
      );
      setDragState((prev) => (prev ? { ...prev, started: true, placement } : null));
    };
    const onUp = () => {
      if (dragState.started && dragState.placement.valid) {
        const nextItems = applyMoveOrSwap(
          page.items,
          dragState.itemId,
          dragState.placement.col,
          dragState.placement.row,
        );
        if (nextItems) {
          onCommitPage({ ...page, items: nextItems });
        }
      }
      setDragState(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragState, onCommitPage, page, stepPx]);

  useEffect(() => {
    if (!resizeState) return;
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - resizeState.startX;
      const dy = e.clientY - resizeState.startY;
      const nextColSpan = Math.max(
        1,
        resizeState.startColSpan + Math.round(dx / stepPx),
      );
      const nextRowSpan = Math.max(
        1,
        resizeState.startRowSpan + Math.round(dy / stepPx),
      );
      const valid = canResizeTile(
        page.items,
        resizeState.itemId,
        nextColSpan,
        nextRowSpan,
      );
      setResizeState((prev) =>
        prev ? { ...prev, nextColSpan, nextRowSpan, valid } : null,
      );
    };
    const onUp = () => {
      if (
        resizeState.valid &&
        (resizeState.nextColSpan !== resizeState.startColSpan ||
          resizeState.nextRowSpan !== resizeState.startRowSpan)
      ) {
        onCommitPage({
          ...page,
          items: page.items.map((it) =>
            it.id === resizeState.itemId
              ? {
                  ...it,
                  col_span: resizeState.nextColSpan,
                  row_span: resizeState.nextRowSpan,
                }
              : it,
          ),
        });
      }
      setResizeState(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [resizeState, onCommitPage, page, stepPx]);

  const clientPointToCell = useCallback(
    (clientX: number, clientY: number) => {
      const el = gridRef.current;
      if (!el) return { col: 0, row: 0 };
      const r = el.getBoundingClientRect();
      const col = Math.max(0, Math.floor((clientX - r.left) / stepPx));
      const row = Math.max(0, Math.floor((clientY - r.top) / stepPx));
      return { col, row };
    },
    [stepPx],
  );

  const placeSceneAt = useCallback(
    (sceneId: string, cell?: { col: number; row: number }) => {
      const slot = cell ?? findNextFreeSlot(page.items, 3, 2);
      const check = resolveDropPlacement(page.items, null, slot.col, slot.row, 3, 2);
      const finalSlot = check.valid ? { col: check.col, row: check.row } : findNextFreeSlot(page.items, 3, 2);
      const tile = createSceneTile(sceneId, finalSlot.col, finalSlot.row);
      onCommitPage({ ...page, items: [...page.items, tile] });
      setSelectedItemId(tile.id);
    },
    [onCommitPage, page],
  );

  const placeLabelAt = useCallback(
    (cell?: { col: number; row: number }) => {
      const slot = cell ?? findNextFreeSlot(page.items, 3, 1);
      const check = resolveDropPlacement(page.items, null, slot.col, slot.row, 3, 1);
      const finalSlot = check.valid ? { col: check.col, row: check.row } : findNextFreeSlot(page.items, 3, 1);
      const tile = createLabelTile("Label", finalSlot.col, finalSlot.row);
      onCommitPage({ ...page, items: [...page.items, tile] });
      setSelectedItemId(tile.id);
      setInlineLabelItemId(tile.id);
    },
    [onCommitPage, page],
  );

  const placeExistingFaderAt = useCallback(
    (faderId: string, cell?: { col: number; row: number }) => {
      const slot = cell ?? findNextFreeSlot(page.items, 1, 4);
      const check = resolveDropPlacement(page.items, null, slot.col, slot.row, 1, 4);
      const finalSlot = check.valid ? { col: check.col, row: check.row } : findNextFreeSlot(page.items, 1, 4);
      const tile = createFaderTile(faderId, finalSlot.col, finalSlot.row);
      onCommitPage({ ...page, items: [...page.items, tile] });
      setSelectedItemId(tile.id);
    },
    [onCommitPage, page],
  );

  const placeAllUnplacedScenes = useCallback(() => {
    const existing = new Set(
      page.items
        .filter((it) => getEffectiveTileKind(it) === "scene")
        .map((it) => it.scene_id),
    );
    const missing = showState.scenes.filter((sc) => !existing.has(sc.id));
    if (missing.length === 0) return;
    const nextItems = [...page.items];
    for (const sc of missing) {
      const slot = findNextFreeSlot(nextItems, 3, 2);
      nextItems.push(createSceneTile(sc.id, slot.col, slot.row));
    }
    onCommitPage({ ...page, items: nextItems });
  }, [onCommitPage, page, showState.scenes]);

  const convertSceneTileToFader = useCallback(
    async (item: LiveTabItemDef) => {
      const sc = sceneById.get(item.scene_id);
      if (!sc) return;
      const existingFader = (showState.live_faders ?? []).find(
        (f) =>
          f.source.kind === "scene_intensity" && f.source.scene_id === sc.id,
      );
      const faderId = existingFader?.id ?? `fdr_sc_${sc.id}`;
      if (!existingFader) {
        await upsertLiveFader({
          id: faderId,
          name: sc.name,
          source: { kind: "scene_intensity", scene_id: sc.id },
          priority: clampPriority(sc.priority),
          color: item.color ?? null,
        });
      }
      const rect = getTileRect(item);
      const others = page.items.filter((it) => it.id !== item.id);
      // Try 1x4 at current col/row, else keep current span if 1x4 collides
      const fitTall = resolveDropPlacement(others, null, rect.col, rect.row, 1, 4);
      const colSpan = fitTall.valid ? 1 : rect.colSpan;
      const rowSpan = fitTall.valid ? 4 : rect.rowSpan;
      const converted: LiveTabItemDef = {
        ...item,
        kind: "fader",
        scene_id: "",
        fader_id: faderId,
        hotkey: null,
        col: rect.col,
        row: rect.row,
        col_span: colSpan,
        row_span: rowSpan,
      };
      onCommitPage({
        ...page,
        items: page.items.map((it) => (it.id === item.id ? converted : it)),
      });
    },
    [onCommitPage, page, sceneById, showState.live_faders, upsertLiveFader],
  );

  const convertFaderTileToScene = useCallback(
    (item: LiveTabItemDef) => {
      if (!item.fader_id) return;
      const fader = faderById.get(item.fader_id);
      if (!fader || fader.source.kind !== "scene_intensity") return;
      const rect = getTileRect(item);
      const others = page.items.filter((it) => it.id !== item.id);
      const fitPad = resolveDropPlacement(others, null, rect.col, rect.row, 3, 2);
      const colSpan = fitPad.valid ? 3 : rect.colSpan;
      const rowSpan = fitPad.valid ? 2 : rect.rowSpan;
      const converted: LiveTabItemDef = {
        ...item,
        kind: "scene",
        scene_id: fader.source.scene_id,
        fader_id: undefined,
        col: rect.col,
        row: rect.row,
        col_span: colSpan,
        row_span: rowSpan,
      };
      onCommitPage({
        ...page,
        items: page.items.map((it) => (it.id === item.id ? converted : it)),
      });
    },
    [faderById, onCommitPage, page],
  );

  const parseDragPayload = (
    e: React.DragEvent,
  ): LivePaletteDragPayload | null => {
    const raw = e.dataTransfer.getData(LIVE_PALETTE_DRAG_MIME);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as LivePaletteDragPayload;
    } catch {
      return null;
    }
  };

  const otherPages = useMemo(
    () => allPages.filter((p) => p.id !== page.id),
    [allPages, page.id],
  );

  return (
    <div
      data-testid={`live-grid-page-${page.id}`}
      className="flex-1 min-h-0 flex overflow-hidden rounded border border-steel/60 bg-void/60"
    >
      {/* Scrollable 2D Grid Canvas */}
      <ScrollArea
        data-testid="live-scene-pads-scroll"
        onContextMenu={(e) => {
          if (fohShowLock) return;
          e.preventDefault();
          const cell = clientPointToCell(e.clientX, e.clientY);
          setCtxMenu({ x: e.clientX, y: e.clientY, cell });
        }}
        className="flex-1 min-w-0 min-h-0"
      >
        <div
          onWheel={(e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.1 : -0.1;
            onChangeZoom(clampZoom(zoom + delta));
          }}
          onClick={() => {
            if (editMode) {
              setSelectedItemId(null);
              setInlineLabelItemId(null);
            }
          }}
          onDragOver={(e) => {
            if (!editMode || fohShowLock) return;
            if (!e.dataTransfer.types.includes(LIVE_PALETTE_DRAG_MIME)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            const cell = clientPointToCell(e.clientX, e.clientY);
            const placement = resolveDropPlacement(
              page.items,
              null,
              cell.col,
              cell.row,
              3,
              2,
            );
            setExternalDropPreview({ ...placement, colSpan: 3, rowSpan: 2 });
          }}
          onDragLeave={() => setExternalDropPreview(null)}
          onDrop={(e) => {
            setExternalDropPreview(null);
            if (!editMode || fohShowLock) return;
            const payload = parseDragPayload(e);
            if (!payload) return;
            e.preventDefault();
            const cell = clientPointToCell(e.clientX, e.clientY);
            if (payload.kind === "scene") {
              placeSceneAt(payload.sceneId, cell);
            } else if (payload.kind === "label") {
              placeLabelAt(cell);
            } else if (payload.kind === "fader") {
              if (payload.faderId) {
                placeExistingFaderAt(payload.faderId, cell);
              } else {
                onRequestNewFaderAt(cell);
              }
            }
          }}
          className="p-2.5 min-h-full relative"
        >
          {page.items.length === 0 && !editMode ? (
            <div
              data-testid="live-grid-empty-state"
              className="h-44 flex items-center justify-center rounded border border-dashed border-steel/70 bg-pitch/50 font-mono text-xs text-fog"
            >
              <span>Empty page.</span>
            </div>
          ) : (
            <div
              ref={gridRef}
              data-testid="live-grid-canvas"
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${gridDims.cols}, ${cellPx}px)`,
                gridTemplateRows: `repeat(${gridDims.rows}, ${cellPx}px)`,
                gap: `${LIVE_GRID_GAP_PX}px`,
                width: `${gridDims.cols * stepPx - LIVE_GRID_GAP_PX}px`,
                height: `${gridDims.rows * stepPx - LIVE_GRID_GAP_PX}px`,
                ...(editMode
                  ? {
                      backgroundImage: `repeating-linear-gradient(to right, rgba(74,90,106,0.22) 0, rgba(74,90,106,0.22) ${cellPx}px, transparent ${cellPx}px, transparent ${stepPx}px), repeating-linear-gradient(to bottom, rgba(74,90,106,0.22) 0, rgba(74,90,106,0.22) ${cellPx}px, transparent ${cellPx}px, transparent ${stepPx}px)`,
                      backgroundBlendMode: "multiply",
                    }
                  : {}),
              }}
              className="relative"
            >
              {/* Edit-mode subtle cell grid background overlay */}
              {editMode && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    backgroundSize: `${stepPx}px ${stepPx}px`,
                    backgroundImage: `linear-gradient(to right, rgba(74,90,106,0.25) 1px, transparent 1px), linear-gradient(to bottom, rgba(74,90,106,0.25) 1px, transparent 1px)`,
                  }}
                />
              )}

              {/* Live Drop Footprint Preview */}
              {dragState?.started && (
                <div
                  data-testid="live-grid-drop-preview"
                  style={{
                    gridColumn: `${dragState.placement.col + 1} / span ${dragState.colSpan}`,
                    gridRow: `${dragState.placement.row + 1} / span ${dragState.rowSpan}`,
                  }}
                  className={`pointer-events-none rounded-md border-2 z-10 ${
                    dragState.placement.mode === "place"
                      ? "border-ember bg-ember/20"
                      : dragState.placement.mode === "swap"
                        ? "border-cobalt bg-cobalt/25"
                        : "border-signal bg-signal/25"
                  }`}
                />
              )}

              {externalDropPreview && (
                <div
                  style={{
                    gridColumn: `${externalDropPreview.col + 1} / span ${externalDropPreview.colSpan}`,
                    gridRow: `${externalDropPreview.row + 1} / span ${externalDropPreview.rowSpan}`,
                  }}
                  className={`pointer-events-none rounded-md border-2 z-10 ${
                    externalDropPreview.valid
                      ? "border-ember bg-ember/20"
                      : "border-signal bg-signal/25"
                  }`}
                />
              )}

              {resizeState && (
                <div
                  data-testid="live-grid-resize-preview"
                  style={{
                    gridColumn: `${resizeState.col + 1} / span ${resizeState.nextColSpan}`,
                    gridRow: `${resizeState.row + 1} / span ${resizeState.nextRowSpan}`,
                  }}
                  className={`pointer-events-none rounded-md border-2 z-10 ${
                    resizeState.valid
                      ? "border-ember bg-ember/15"
                      : "border-signal bg-signal/25"
                  }`}
                />
              )}

              {page.items.map((item) => {
                const kind = getEffectiveTileKind(item);
                const fader =
                  kind === "fader" && item.fader_id
                    ? faderById.get(item.fader_id) ?? null
                    : null;
                const sceneId =
                  kind === "scene"
                    ? item.scene_id
                    : fader?.source.kind === "scene_intensity"
                      ? fader.source.scene_id
                      : "";
                const scene = sceneId ? sceneById.get(sceneId) ?? null : null;
                const isGroupFader = fader?.source.kind === "group_dimmer";
                const faderLevel = fader
                  ? liveFaderValues[fader.id] ?? (isGroupFader ? 1.0 : 0.0)
                  : 0;
                const midiSummary =
                  kind === "scene"
                    ? midiBySceneId[item.scene_id]
                    : kind === "fader" && item.fader_id
                      ? midiByFaderId[item.fader_id]
                      : undefined;
                const isMidiTargeted =
                  midiMappingActive &&
                  ((kind === "scene" &&
                    midiLearnTarget?.type === "scene_trigger" &&
                    midiLearnTarget.scene_id === item.scene_id) ||
                    (kind === "fader" &&
                      Boolean(item.fader_id) &&
                      midiLearnTarget?.type === "live_fader" &&
                      midiLearnTarget.fader_id === item.fader_id));

                return (
                  <LiveGridTileCard
                    key={item.id}
                    item={item}
                    scene={scene}
                    fader={fader}
                    fxLibrary={showState.fx_library}
                    bankColors={showState.bank_colors ?? {}}
                    groupNames={groupNames}
                    sceneNames={sceneNames}
                    isActive={
                      kind === "scene" && activeSceneIdSet.has(item.scene_id)
                    }
                    isSceneFlash={Boolean(flashSceneIds[item.scene_id])}
                    faderLevel={faderLevel}
                    midiSummary={midiSummary}
                    editMode={editMode}
                    selected={selectedItemId === item.id}
                    inlineEditingLabel={inlineLabelItemId === item.id}
                    keyMappingActive={keyMappingActive}
                    isKeySelected={
                      keyMappingActive &&
                      selectedMappingTarget === `tile:${item.id}`
                    }
                    midiMappingActive={midiMappingActive}
                    isMidiTargeted={isMidiTargeted}
                    fohShowLock={fohShowLock}
                    isDragging={
                      Boolean(dragState?.started) &&
                      dragState?.itemId === item.id
                    }
                    onSelect={() => {
                      setSelectedItemId(item.id);
                      if (inlineLabelItemId && inlineLabelItemId !== item.id) {
                        setInlineLabelItemId(null);
                      }
                    }}
                    onTriggerScene={(sid) => void triggerScene(sid)}
                    onReleaseScene={(sid) => void releaseScene(sid)}
                    onSetFaderLevel={(fid, val) => void setLiveFader(fid, val)}
                    onSelectKeyTarget={(tid) =>
                      setSelectedMappingTarget(`tile:${tid}`)
                    }
                    onSelectMidiScene={(sid) =>
                      void setMidiLearnTarget({
                        type: "scene_trigger",
                        scene_id: sid,
                      })
                    }
                    onSelectMidiFader={(fid) =>
                      void setMidiLearnTarget({
                        type: "live_fader",
                        fader_id: fid,
                      })
                    }
                    onCommitLabelText={(tid, nextText) => {
                      onCommitPage({
                        ...page,
                        items: page.items.map((it) =>
                          it.id === tid ? { ...it, label: nextText } : it,
                        ),
                      });
                    }}
                    onStartInlineLabelEdit={(tid) => setInlineLabelItemId(tid)}
                    onStopInlineLabelEdit={() => setInlineLabelItemId(null)}
                    onStartDrag={(it, e) => {
                      const r = getTileRect(it);
                      setDragState({
                        itemId: it.id,
                        originCol: r.col,
                        originRow: r.row,
                        colSpan: r.colSpan,
                        rowSpan: r.rowSpan,
                        startX: e.clientX,
                        startY: e.clientY,
                        started: false,
                        placement: {
                          valid: true,
                          mode: "place",
                          col: r.col,
                          row: r.row,
                          swapWithId: null,
                        },
                      });
                    }}
                    onStartResize={(it, e) => {
                      const r = getTileRect(it);
                      setResizeState({
                        itemId: it.id,
                        col: r.col,
                        row: r.row,
                        startColSpan: r.colSpan,
                        startRowSpan: r.rowSpan,
                        nextColSpan: r.colSpan,
                        nextRowSpan: r.rowSpan,
                        valid: true,
                        startX: e.clientX,
                        startY: e.clientY,
                      });
                    }}
                    onOpenContextMenu={(it, x, y) => {
                      setCtxMenu({ x, y, item: it });
                    }}
                  />
                );
              })}
            </div>
          )}
        </div>
      </ScrollArea>

      {/* Inline Edit Palette (Right edge of Grid when Edit Mode is active) */}
      {allowEditPalette && editMode && !fohShowLock && (
        <LiveGridEditPalette
          page={page}
          scenes={showState.scenes}
          bankColors={showState.bank_colors ?? {}}
          liveFaders={showState.live_faders ?? []}
          selectedItem={selectedItem}
          onToggleAutoAppend={(enabled) =>
            onCommitPage({ ...page, auto_append_scenes: enabled })
          }
          onPlaceScene={(sid) => placeSceneAt(sid)}
          onPlaceAllUnplacedScenes={placeAllUnplacedScenes}
          onPlaceLabel={() => placeLabelAt()}
          onAddNewFader={() => onRequestNewFaderAt(null)}
          onPlaceExistingFader={(fid) => placeExistingFaderAt(fid)}
          onUpdateItem={(updated) =>
            onCommitPage({
              ...page,
              items: page.items.map((it) =>
                it.id === updated.id ? updated : it,
              ),
            })
          }
          onRemoveItem={(itemId) => {
            onCommitPage({
              ...page,
              items: page.items.filter((it) => it.id !== itemId),
            });
            if (selectedItemId === itemId) setSelectedItemId(null);
          }}
          onConvertSceneTileToFader={(it) => void convertSceneTileToFader(it)}
          onConvertFaderTileToScene={convertFaderTileToScene}
          onEditFaderDef={onEditFaderDef}
        />
      )}

      {/* Tile & Surface Right-Click Context Menu */}
      {ctxMenu && (
        <LiveGridContextMenu
          ctxMenu={ctxMenu}
          fohShowLock={fohShowLock}
          editMode={editMode}
          otherPages={otherPages}
          faderById={faderById}
          onClose={() => setCtxMenu(null)}
          onResetFader={(fid, defVal) => void setLiveFader(fid, defVal)}
          onConvertSceneToFader={(it) => void convertSceneTileToFader(it)}
          onConvertFaderToScene={convertFaderTileToScene}
          onEditFaderDef={onEditFaderDef}
          onBindMidiFader={(fid) =>
            void setMidiLearnTarget({ type: "live_fader", fader_id: fid })
          }
          onEditLabel={(tid) => {
            onToggleEditMode(true);
            setSelectedItemId(tid);
            setInlineLabelItemId(tid);
          }}
          onEditInInspector={(tid) => {
            onToggleEditMode(true);
            setSelectedItemId(tid);
          }}
          onSendItemToPage={onSendItemToPage}
          onRemoveItem={(tid) => {
            onCommitPage({
              ...page,
              items: page.items.filter((it) => it.id !== tid),
            });
            if (selectedItemId === tid) setSelectedItemId(null);
          }}
          onAddLabelAtCell={(cell) => {
            onToggleEditMode(true);
            placeLabelAt(cell);
          }}
          onAddFaderAtCell={onRequestNewFaderAt}
          onToggleEditMode={onToggleEditMode}
          onPopOutPage={onPopOutPage}
        />
      )}
    </div>
  );
}
