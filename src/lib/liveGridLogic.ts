import type {
  LiveFaderDef,
  LiveLabelAlign,
  LiveLabelFontSize,
  LiveTabDef,
  LiveTabItemDef,
  LiveTabItemKind,
} from "../types/generated";
import type { SceneDef } from "./mixerLogic";

export const LIVE_GRID_BASE_COLS = 24;
export const LIVE_GRID_BASE_ROWS = 14;
export const LIVE_GRID_CELL_BASE_PX = 40;
export const LIVE_GRID_GAP_PX = 4;
export const LIVE_GRID_MIN_ZOOM = 0.6;
export const LIVE_GRID_MAX_ZOOM = 1.6;
export const DEFAULT_LIVE_PAGE_ID = "page_1";

export interface TileGridRect {
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
}

export interface DropPlacementResult {
  valid: boolean;
  mode: "place" | "swap" | "invalid";
  col: number;
  row: number;
  swapWithId: string | null;
}

export function getDefaultTileSpan(kind: LiveTabItemKind): {
  colSpan: number;
  rowSpan: number;
} {
  switch (kind) {
    case "label":
      return { colSpan: 3, rowSpan: 1 };
    case "fader":
      return { colSpan: 1, rowSpan: 4 };
    default:
      return { colSpan: 3, rowSpan: 2 };
  }
}

export function getEffectiveTileKind(item: LiveTabItemDef): LiveTabItemKind {
  return item.kind ?? "scene";
}

export function getTileRect(item: LiveTabItemDef): TileGridRect {
  const kind = getEffectiveTileKind(item);
  const def = getDefaultTileSpan(kind);
  return {
    col: Math.max(0, Math.round(item.col ?? 0)),
    row: Math.max(0, Math.round(item.row ?? 0)),
    colSpan: Math.max(1, Math.round(item.col_span ?? def.colSpan)),
    rowSpan: Math.max(1, Math.round(item.row_span ?? def.rowSpan)),
  };
}

export function rectsOverlap(a: TileGridRect, b: TileGridRect): boolean {
  return (
    a.col < b.col + b.colSpan &&
    a.col + a.colSpan > b.col &&
    a.row < b.row + b.rowSpan &&
    a.row + a.rowSpan > b.row
  );
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(
    LIVE_GRID_MIN_ZOOM,
    Math.min(LIVE_GRID_MAX_ZOOM, Math.round(zoom * 20) / 20),
  );
}

export function findNextFreeSlot(
  items: readonly LiveTabItemDef[],
  colSpan: number,
  rowSpan: number,
  gridCols = LIVE_GRID_BASE_COLS,
): { col: number; row: number } {
  const w = Math.max(1, Math.round(colSpan));
  const h = Math.max(1, Math.round(rowSpan));
  const cols = Math.max(w, gridCols);
  const rects: TileGridRect[] = items
    .filter((it) => it.col != null && it.row != null)
    .map(getTileRect);
  const maxRow = rects.reduce((acc, r) => Math.max(acc, r.row + r.rowSpan), 0);

  for (let row = 0; row <= maxRow + 4; row++) {
    for (let col = 0; col <= cols - w; col++) {
      const candidate: TileGridRect = { col, row, colSpan: w, rowSpan: h };
      if (!rects.some((r) => rectsOverlap(candidate, r))) {
        return { col, row };
      }
    }
  }
  return { col: 0, row: maxRow };
}

export function resolveDropPlacement(
  items: readonly LiveTabItemDef[],
  movingId: string | null,
  targetCol: number,
  targetRow: number,
  colSpan: number,
  rowSpan: number,
): DropPlacementResult {
  const col = Math.max(0, Math.round(targetCol));
  const row = Math.max(0, Math.round(targetRow));
  const candidate: TileGridRect = {
    col,
    row,
    colSpan: Math.max(1, Math.round(colSpan)),
    rowSpan: Math.max(1, Math.round(rowSpan)),
  };

  const others = items.filter((it) => it.id !== movingId);
  const colliding = others.filter((it) => rectsOverlap(candidate, getTileRect(it)));

  if (colliding.length === 0) {
    return { valid: true, mode: "place", col, row, swapWithId: null };
  }

  if (colliding.length === 1 && movingId) {
    const moving = items.find((it) => it.id === movingId);
    const target = colliding[0];
    if (moving && target) {
      const movingRect = getTileRect(moving);
      const targetRect = getTileRect(target);
      if (
        movingRect.colSpan === targetRect.colSpan &&
        movingRect.rowSpan === targetRect.rowSpan
      ) {
        const swappedTarget: TileGridRect = {
          col: movingRect.col,
          row: movingRect.row,
          colSpan: targetRect.colSpan,
          rowSpan: targetRect.rowSpan,
        };
        const rest = others.filter((it) => it.id !== target.id);
        const swapCollides = rest.some((it) =>
          rectsOverlap(swappedTarget, getTileRect(it)),
        );
        if (!swapCollides) {
          return {
            valid: true,
            mode: "swap",
            col: targetRect.col,
            row: targetRect.row,
            swapWithId: target.id,
          };
        }
      }
    }
  }

  return { valid: false, mode: "invalid", col, row, swapWithId: null };
}

export function applyMoveOrSwap(
  items: readonly LiveTabItemDef[],
  movingId: string,
  targetCol: number,
  targetRow: number,
): LiveTabItemDef[] | null {
  const moving = items.find((it) => it.id === movingId);
  if (!moving) return null;
  const movingRect = getTileRect(moving);
  const placement = resolveDropPlacement(
    items,
    movingId,
    targetCol,
    targetRow,
    movingRect.colSpan,
    movingRect.rowSpan,
  );
  if (!placement.valid) return null;

  if (placement.mode === "swap" && placement.swapWithId) {
    return items.map((it) => {
      if (it.id === movingId) {
        return {
          ...it,
          col: placement.col,
          row: placement.row,
          col_span: movingRect.colSpan,
          row_span: movingRect.rowSpan,
        };
      }
      if (it.id === placement.swapWithId) {
        return {
          ...it,
          col: movingRect.col,
          row: movingRect.row,
        };
      }
      return it;
    });
  }

  return items.map((it) =>
    it.id === movingId
      ? {
          ...it,
          col: placement.col,
          row: placement.row,
          col_span: movingRect.colSpan,
          row_span: movingRect.rowSpan,
        }
      : it,
  );
}

export function canResizeTile(
  items: readonly LiveTabItemDef[],
  itemId: string,
  nextColSpan: number,
  nextRowSpan: number,
): boolean {
  const w = Math.round(nextColSpan);
  const h = Math.round(nextRowSpan);
  if (w < 1 || h < 1) return false;
  const target = items.find((it) => it.id === itemId);
  if (!target) return false;
  const rect = getTileRect(target);
  const candidate: TileGridRect = {
    col: rect.col,
    row: rect.row,
    colSpan: w,
    rowSpan: h,
  };
  return !items.some(
    (it) => it.id !== itemId && rectsOverlap(candidate, getTileRect(it)),
  );
}

export function computeGridDimensions(
  items: readonly LiveTabItemDef[],
  extraPadCols = 2,
  extraPadRows = 2,
): { cols: number; rows: number } {
  let maxRight = 0;
  let maxBottom = 0;
  for (const item of items) {
    const r = getTileRect(item);
    maxRight = Math.max(maxRight, r.col + r.colSpan);
    maxBottom = Math.max(maxBottom, r.row + r.rowSpan);
  }
  return {
    cols: Math.max(LIVE_GRID_BASE_COLS, maxRight + extraPadCols),
    rows: Math.max(LIVE_GRID_BASE_ROWS, maxBottom + extraPadRows),
  };
}

export function createSceneTile(
  sceneId: string,
  col: number,
  row: number,
  overrides?: Partial<LiveTabItemDef>,
): LiveTabItemDef {
  return {
    id: `ti_sc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind: "scene",
    scene_id: sceneId,
    label: null,
    color: null,
    trigger_mode: "inherit",
    hotkey: null,
    section_id: null,
    col,
    row,
    col_span: 3,
    row_span: 2,
    ...overrides,
  };
}

export function createLabelTile(
  text: string,
  col: number,
  row: number,
  overrides?: Partial<LiveTabItemDef>,
): LiveTabItemDef {
  return {
    id: `ti_lbl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind: "label",
    scene_id: "",
    label: text,
    color: null,
    font_size: "md" as LiveLabelFontSize,
    align: "left" as LiveLabelAlign,
    trigger_mode: "inherit",
    hotkey: null,
    section_id: null,
    col,
    row,
    col_span: 3,
    row_span: 1,
    ...overrides,
  };
}

export function createFaderTile(
  faderId: string,
  col: number,
  row: number,
  overrides?: Partial<LiveTabItemDef>,
): LiveTabItemDef {
  return {
    id: `ti_fdr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind: "fader",
    scene_id: "",
    fader_id: faderId,
    label: null,
    color: null,
    trigger_mode: "inherit",
    hotkey: null,
    section_id: null,
    col,
    row,
    col_span: 1,
    row_span: 4,
    ...overrides,
  };
}

/**
 * Migrates legacy LiveTabDef (sections + unpositioned flat items) into
 * 2D grid coordinates with Label tiles replacing legacy Sections.
 */
export function normalizeLiveTabToGrid(tab: LiveTabDef): LiveTabDef {
  const hasLegacySections = (tab.sections?.length ?? 0) > 0;
  const hasUnpositioned = tab.items.some(
    (it) => it.col === undefined || it.col === null || it.row === undefined || it.row === null,
  );
  if (!hasLegacySections && !hasUnpositioned) {
    return tab;
  }

  const placed: LiveTabItemDef[] = [];
  const positionedAlready = tab.items.filter(
    (it) => it.col != null && it.row != null && !it.section_id,
  );
  for (const it of positionedAlready) {
    const r = getTileRect(it);
    placed.push({
      ...it,
      kind: getEffectiveTileKind(it),
      col: r.col,
      row: r.row,
      col_span: r.colSpan,
      row_span: r.rowSpan,
    });
  }

  let curRow = placed.reduce((acc, it) => {
    const r = getTileRect(it);
    return Math.max(acc, r.row + r.rowSpan);
  }, 0);

  const sectionIds = new Set((tab.sections ?? []).map((s) => s.id));
  const unsectionedUnpositioned = tab.items.filter(
    (it) =>
      (it.col == null || it.row == null) &&
      (!it.section_id || !sectionIds.has(it.section_id)),
  );
  const perRow = 4;
  if (unsectionedUnpositioned.length > 0) {
    unsectionedUnpositioned.forEach((it, idx) => {
      const kind = getEffectiveTileKind(it);
      const def = getDefaultTileSpan(kind);
      const col = (idx % perRow) * 3;
      const row = curRow + Math.floor(idx / perRow) * 2;
      placed.push({
        ...it,
        kind,
        section_id: null,
        col,
        row,
        col_span: it.col_span ?? def.colSpan,
        row_span: it.row_span ?? def.rowSpan,
      });
    });
    curRow += Math.ceil(unsectionedUnpositioned.length / perRow) * 2;
  }

  for (const sec of tab.sections ?? []) {
    const secItems = tab.items.filter((it) => it.section_id === sec.id);
    const labelSpan = Math.min(12, Math.max(3, secItems.length * 3));
    placed.push(
      createLabelTile(sec.name, 0, curRow, {
        id: `lbl_sec_${sec.id}`,
        color: sec.color ?? null,
        font_size: "sm",
        align: "left",
        col_span: labelSpan,
        row_span: 1,
      }),
    );
    curRow += 1;
    secItems.forEach((it, idx) => {
      const kind = getEffectiveTileKind(it);
      const def = getDefaultTileSpan(kind);
      const col = (idx % perRow) * 3;
      const row = curRow + Math.floor(idx / perRow) * 2;
      placed.push({
        ...it,
        kind,
        section_id: null,
        col,
        row,
        col_span: it.col_span ?? def.colSpan,
        row_span: it.row_span ?? def.rowSpan,
      });
    });
    if (secItems.length > 0) {
      curRow += Math.ceil(secItems.length / perRow) * 2;
    }
  }

  return {
    ...tab,
    sections: [],
    items: placed,
  };
}

export interface DefaultPageSeedInput {
  scenes: readonly SceneDef[];
  bank_colors?: Record<string, string>;
  live_faders?: readonly LiveFaderDef[];
  key_bindings?: Record<string, string>;
}

/**
 * Deterministically builds the standard "Page 1" from existing show scenes
 * (grouped by Bank with Bank Label tiles), legacy Live Faders, and migrated scene hotkeys.
 */
export function buildDefaultLivePage(input: DefaultPageSeedInput): LiveTabDef {
  const order: string[] = [];
  const grouped = new Map<string, SceneDef[]>();
  for (const sc of input.scenes) {
    const bank = sc.bank?.trim() || "Overlay";
    if (!grouped.has(bank)) {
      grouped.set(bank, []);
      order.push(bank);
    }
    grouped.get(bank)?.push(sc);
  }

  const items: LiveTabItemDef[] = [];
  let curRow = 0;
  const colsPerBankRow = 4; // 4 tiles * 3 cols = 12 cols

  for (const bank of order) {
    const bankScenes = grouped.get(bank) ?? [];
    const bankColor = input.bank_colors?.[bank] ?? "#3366CC";
    const span = Math.min(12, Math.max(3, bankScenes.length * 3));
    items.push(
      createLabelTile(bank, 0, curRow, {
        id: `seed_lbl_${bank.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
        color: bankColor,
        font_size: "sm",
        align: "left",
        col_span: span,
        row_span: 1,
      }),
    );
    curRow += 1;

    bankScenes.forEach((sc, idx) => {
      const col = (idx % colsPerBankRow) * 3;
      const row = curRow + Math.floor(idx / colsPerBankRow) * 2;
      const migratedKey = input.key_bindings?.[sc.id] ?? null;
      items.push(
        createSceneTile(sc.id, col, row, {
          id: `seed_sc_${sc.id}`,
          hotkey: migratedKey,
        }),
      );
    });
    const rowsUsed = Math.max(1, Math.ceil(bankScenes.length / colsPerBankRow));
    curRow += rowsUsed * 2;
  }

  const faders = input.live_faders ?? [];
  for (const fader of faders) {
    const preferredCol =
      order.length > 0 ? 13 : 0;
    let slot = { col: preferredCol, row: 0 };
    const preferredOk = !items.some((it) =>
      rectsOverlap(
        { col: slot.col, row: slot.row, colSpan: 1, rowSpan: 4 },
        getTileRect(it),
      ),
    );
    if (!preferredOk) {
      // Try next fader columns to the right of the 12-col scene area first
      let foundRight: { col: number; row: number } | null = null;
      if (order.length > 0) {
        for (let r = 0; r <= Math.max(curRow, 8) && !foundRight; r += 4) {
          for (let c = 13; c <= LIVE_GRID_BASE_COLS - 1; c += 2) {
            const cand: TileGridRect = { col: c, row: r, colSpan: 1, rowSpan: 4 };
            if (!items.some((it) => rectsOverlap(cand, getTileRect(it)))) {
              foundRight = { col: c, row: r };
              break;
            }
          }
        }
      }
      slot = foundRight ?? findNextFreeSlot(items, 1, 4);
    }
    items.push(
      createFaderTile(fader.id, slot.col, slot.row, {
        id: `seed_fdr_${fader.id}`,
      }),
    );
  }

  return {
    id: DEFAULT_LIVE_PAGE_ID,
    name: "Page 1",
    color: null,
    auto_append_scenes: true,
    sections: [],
    items,
  };
}

export function getEffectiveLivePages(input: {
  live_tabs?: readonly LiveTabDef[];
  scenes: readonly SceneDef[];
  bank_colors?: Record<string, string>;
  live_faders?: readonly LiveFaderDef[];
  key_bindings?: Record<string, string>;
}): { pages: LiveTabDef[]; isSeededVirtual: boolean } {
  if (input.live_tabs && input.live_tabs.length > 0) {
    return {
      pages: input.live_tabs.map(normalizeLiveTabToGrid),
      isSeededVirtual: false,
    };
  }
  return {
    pages: [buildDefaultLivePage(input)],
    isSeededVirtual: true,
  };
}

/**
 * Web simulation mirror of Rust `auto_append_scene_to_live_tabs`.
 */
export function autoAppendSceneToLiveTabsSim(
  tabs: readonly LiveTabDef[] | undefined,
  sceneId: string,
): LiveTabDef[] {
  if (!tabs || tabs.length === 0) return [];
  return tabs.map((tab) => {
    if (!tab.auto_append_scenes) return tab;
    const exists = tab.items.some(
      (it) => getEffectiveTileKind(it) === "scene" && it.scene_id === sceneId,
    );
    if (exists) return tab;
    const slot = findNextFreeSlot(tab.items, 3, 2);
    return {
      ...tab,
      items: [
        ...tab.items,
        createSceneTile(sceneId, slot.col, slot.row, {
          id: `ti_auto_${tab.id}_${sceneId}`,
        }),
      ],
    };
  });
}
