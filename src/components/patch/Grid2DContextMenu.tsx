import {
  CheckSquare,
  LayoutGrid,
  Maximize2,
  RotateCcw,
  RotateCw,
  Sun,
  X,
} from "lucide-react";
import type { QuickArrangePreset } from "../../lib/patchSheetLogic";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
} from "../ui";

export interface Grid2DContextMenuProps {
  x: number;
  y: number;
  onClose: () => void;
  hasFixtures: boolean;
  hasSelection: boolean;
  selectedFixtureName: string | null;
  isLocatingSelected: boolean;
  onToggleLocate: () => void;
  onRotate90: () => void;
  onResetRotationAndScale: () => void;
  onQuickArrange: (preset: QuickArrangePreset) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onFitAll: () => void;
  onResetZoom: () => void;
}

const ARRANGE_PRESETS: ReadonlyArray<{
  id: QuickArrangePreset;
  label: string;
}> = [
  { id: "line_h", label: "Arrange: Line H" },
  { id: "line_v", label: "Arrange: Line V" },
  { id: "arc", label: "Arrange: Arc / Circle" },
  { id: "grid", label: "Arrange: Grid" },
  { id: "distribute", label: "Arrange: Distribute Evenly" },
];

export function Grid2DContextMenu({
  x,
  y,
  onClose,
  hasFixtures,
  hasSelection,
  selectedFixtureName,
  isLocatingSelected,
  onToggleLocate,
  onRotate90,
  onResetRotationAndScale,
  onQuickArrange,
  onSelectAll,
  onClearSelection,
  onFitAll,
  onResetZoom,
}: Grid2DContextMenuProps) {
  return (
    <ContextMenu
      x={x}
      y={y}
      testId="grid-2d-context-menu"
      minWidthClassName="min-w-[215px]"
      onClose={onClose}
    >
      {selectedFixtureName && (
        <>
          <ContextMenuItem
            testId="grid-ctx-locate"
            icon={<Sun className="w-3.5 h-3.5 text-ember" />}
            shortcut={isLocatingSelected ? "ON" : undefined}
            onClick={() => {
              onToggleLocate();
              onClose();
            }}
          >
            {isLocatingSelected
              ? `Stop Locating "${selectedFixtureName}"`
              : `Locate "${selectedFixtureName}"`}
          </ContextMenuItem>
          <ContextMenuItem
            ariaLabel="Rotate 90 Degrees"
            testId="grid-ctx-rotate-90"
            icon={<RotateCw className="w-3.5 h-3.5" />}
            onClick={() => {
              onRotate90();
              onClose();
            }}
          >
            Rotate +90°
          </ContextMenuItem>
          <ContextMenuItem
            testId="reset-rotation-scale-btn"
            ariaLabel="Reset Rotation and Scale"
            icon={<RotateCcw className="w-3.5 h-3.5" />}
            onClick={() => {
              onResetRotationAndScale();
              onClose();
            }}
          >
            Reset Rotation &amp; Scale
          </ContextMenuItem>
          <ContextMenuSeparator />
        </>
      )}

      {hasFixtures && (
        <>
          <ContextMenuLabel>Quick Arrange</ContextMenuLabel>
          {ARRANGE_PRESETS.map((opt) => (
            <ContextMenuItem
              key={opt.id}
              testId={`grid-arrange-${opt.id}`}
              icon={<LayoutGrid className="w-3.5 h-3.5" />}
              onClick={() => {
                onQuickArrange(opt.id);
                onClose();
              }}
            >
              {opt.label}
            </ContextMenuItem>
          ))}
          <ContextMenuSeparator />
        </>
      )}

      <ContextMenuItem
        testId="grid-ctx-fit-all"
        icon={<Maximize2 className="w-3.5 h-3.5" />}
        onClick={() => {
          onFitAll();
          onClose();
        }}
      >
        Fit All Fixtures
      </ContextMenuItem>
      <ContextMenuItem
        testId="grid-ctx-reset-zoom"
        onClick={() => {
          onResetZoom();
          onClose();
        }}
      >
        Reset Zoom (100%)
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        testId="grid-ctx-select-all"
        icon={<CheckSquare className="w-3.5 h-3.5" />}
        disabled={!hasFixtures}
        onClick={() => {
          onSelectAll();
          onClose();
        }}
      >
        Select All Fixtures
      </ContextMenuItem>
      <ContextMenuItem
        testId="grid-toolbar-clear-selection-btn"
        icon={<X className="w-3.5 h-3.5" />}
        disabled={!hasSelection}
        onClick={() => {
          onClearSelection();
          onClose();
        }}
      >
        Clear Selection
      </ContextMenuItem>
    </ContextMenu>
  );
}
