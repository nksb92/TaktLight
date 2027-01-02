import {
  ChevronDown,
  ChevronRight,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
} from "lucide-react";
import type { BeamPaletteDef, PositionPaletteDef } from "../../lib/movingHeadLogic";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
} from "../ui";

export type MovingHeadPaletteMenuState =
  | { kind: "position"; palette: PositionPaletteDef; x: number; y: number }
  | { kind: "beam"; palette: BeamPaletteDef; x: number; y: number };

export interface MovingHeadPaletteMenuProps {
  menu: MovingHeadPaletteMenuState | null;
  onClose: () => void;
  onApplyPosition: (palette: PositionPaletteDef) => void;
  onUpdatePositionFromCurrent: (palette: PositionPaletteDef) => void;
  onDeletePosition: (id: string) => void;
  onApplyBeam: (palette: BeamPaletteDef) => void;
  onUpdateBeamFromCurrent: (palette: BeamPaletteDef) => void;
  onDeleteBeam: (id: string) => void;
}

export function MovingHeadPaletteMenu({
  menu,
  onClose,
  onApplyPosition,
  onUpdatePositionFromCurrent,
  onDeletePosition,
  onApplyBeam,
  onUpdateBeamFromCurrent,
  onDeleteBeam,
}: MovingHeadPaletteMenuProps) {
  if (!menu) return null;

  if (menu.kind === "position") {
    const pp = menu.palette;
    return (
      <ContextMenu
        x={menu.x}
        y={menu.y}
        testId={`pos-palette-context-menu-${pp.id}`}
        onClose={onClose}
      >
        <ContextMenuItem
          onClick={() => {
            onApplyPosition(pp);
            onClose();
          }}
        >
          Recall "{pp.name}"
        </ContextMenuItem>
        <ContextMenuItem
          testId={`update-pos-palette-${pp.id}`}
          icon={<RefreshCw className="w-3.5 h-3.5" />}
          onClick={() => {
            onUpdatePositionFromCurrent(pp);
            onClose();
          }}
        >
          Update from Current Pan/Tilt
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          ariaLabel={`Delete position palette ${pp.name}`}
          icon={<Trash2 className="w-3.5 h-3.5" />}
          danger
          onClick={() => {
            onDeletePosition(pp.id);
            onClose();
          }}
        >
          Delete Position Palette
        </ContextMenuItem>
      </ContextMenu>
    );
  }

  const bp = menu.palette;
  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      testId={`beam-palette-context-menu-${bp.id}`}
      onClose={onClose}
    >
      <ContextMenuItem
        onClick={() => {
          onApplyBeam(bp);
          onClose();
        }}
      >
        Recall "{bp.name}"
      </ContextMenuItem>
      <ContextMenuItem
        testId={`update-beam-palette-${bp.id}`}
        icon={<RefreshCw className="w-3.5 h-3.5" />}
        onClick={() => {
          onUpdateBeamFromCurrent(bp);
          onClose();
        }}
      >
        Update from Current Beam
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        ariaLabel={`Delete beam palette ${bp.name}`}
        icon={<Trash2 className="w-3.5 h-3.5" />}
        danger
        onClick={() => {
          onDeleteBeam(bp.id);
          onClose();
        }}
      >
        Delete Beam Palette
      </ContextMenuItem>
    </ContextMenu>
  );
}

export function MovingHeadPresetAuthoringDrawer({
  setupOpen,
  onToggleSetup,
  posName,
  onPosNameChange,
  onSavePositionPalette,
  selectedPosPalette,
  onUpdatePositionPalette,
  beamName,
  onBeamNameChange,
  onSaveBeamPalette,
  selectedBeamPalette,
  onUpdateBeamPalette,
}: {
  setupOpen: boolean;
  onToggleSetup: () => void;
  posName: string;
  onPosNameChange: (v: string) => void;
  onSavePositionPalette: () => void;
  selectedPosPalette?: PositionPaletteDef | null;
  onUpdatePositionPalette?: (pal: PositionPaletteDef) => void;
  beamName: string;
  onBeamNameChange: (v: string) => void;
  onSaveBeamPalette: () => void;
  selectedBeamPalette?: BeamPaletteDef | null;
  onUpdateBeamPalette?: (pal: BeamPaletteDef) => void;
}) {
  return (
    <div className="bg-ink/50 border border-steel/70 rounded-panel overflow-hidden">
      <button
        type="button"
        data-testid="mh-setup-toggle-btn"
        aria-expanded={setupOpen}
        onClick={onToggleSetup}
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
          <div className="flex flex-col gap-1.5">
            <span className="font-mono text-[10px] uppercase text-fog">
              Save Current Position Palette
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                aria-label="Position Palette Name"
                value={posName}
                onChange={(e) => onPosNameChange(e.target.value)}
                placeholder="Position name"
                className="flex-1 min-w-0 h-7 bg-pitch border border-steel rounded px-2 text-xs font-sans text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
              />
              {selectedPosPalette && onUpdatePositionPalette && (
                <button
                  type="button"
                  data-testid="mh-drawer-update-pos-palette-btn"
                  title={`Update "${selectedPosPalette.name}" in place`}
                  onClick={() => onUpdatePositionPalette(selectedPosPalette)}
                  className="h-7 px-2 rounded bg-ink border border-steel hover:border-ember text-frost font-mono text-[11px] inline-flex items-center justify-center gap-1 shrink-0"
                >
                  <RefreshCw className="w-3 h-3 text-ember" />
                  Update
                </button>
              )}
              <button
                type="button"
                data-testid="mh-save-pos-palette-btn"
                onClick={onSavePositionPalette}
                className="h-7 px-2.5 rounded bg-ember hover:bg-burnt text-frost font-mono text-[11px] inline-flex items-center justify-center gap-1 shrink-0"
              >
                <Plus className="w-3 h-3" />
                Save
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5 pt-2 border-t border-steel/50">
            <span className="font-mono text-[10px] uppercase text-fog">
              Save Current Beam Palette
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                aria-label="Beam Palette Name"
                value={beamName}
                onChange={(e) => onBeamNameChange(e.target.value)}
                placeholder="Beam preset name"
                className="flex-1 min-w-0 h-7 bg-pitch border border-steel rounded px-2 text-xs font-sans text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
              />
              {selectedBeamPalette && onUpdateBeamPalette && (
                <button
                  type="button"
                  data-testid="mh-drawer-update-beam-palette-btn"
                  title={`Update "${selectedBeamPalette.name}" in place`}
                  onClick={() => onUpdateBeamPalette(selectedBeamPalette)}
                  className="h-7 px-2 rounded bg-ink border border-steel hover:border-ember text-frost font-mono text-[11px] inline-flex items-center justify-center gap-1 shrink-0"
                >
                  <RefreshCw className="w-3 h-3 text-ember" />
                  Update
                </button>
              )}
              <button
                type="button"
                data-testid="mh-save-beam-palette-btn"
                onClick={onSaveBeamPalette}
                className="h-7 px-2.5 rounded bg-ink border border-steel hover:border-ember text-frost font-mono text-[11px] inline-flex items-center justify-center gap-1 shrink-0"
              >
                <Plus className="w-3 h-3" />
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
