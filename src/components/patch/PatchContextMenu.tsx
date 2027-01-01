import {
  CheckCircle2,
  Crosshair,
  Layers,
  Sun,
  Trash2,
} from "lucide-react";
import type { FixtureInstance } from "../../lib/patchLogic";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
} from "../ui";

export interface PatchContextMenuProps {
  x: number;
  y: number;
  fixture: FixtureInstance | null;
  selectedIds: string[];
  isLocating: boolean;
  onClose: () => void;
  onToggleLocate: (fixtureId: string) => void;
  onMoveOnGrid: (fixtureId: string) => void;
  onInspectProfile: (profileId: string) => void;
  onRigCheck: (fixtureId: string) => void;
  onUnpatchSingle: (fixtureId: string) => void;
  onBatchUnpatch: (fixtureIds: string[]) => void;
}

export function PatchContextMenu({
  x,
  y,
  fixture,
  selectedIds,
  isLocating,
  onClose,
  onToggleLocate,
  onMoveOnGrid,
  onInspectProfile,
  onRigCheck,
  onUnpatchSingle,
  onBatchUnpatch,
}: PatchContextMenuProps) {
  if (!fixture) return null;
  const isBatch =
    selectedIds.length > 1 && selectedIds.includes(fixture.id);

  return (
    <ContextMenu
      x={x}
      y={y}
      testId="patch-fixture-context-menu"
      onClose={onClose}
    >
      <ContextMenuItem
        testId="patch-ctx-locate"
        icon={<Sun className="w-3.5 h-3.5 text-ember" />}
        shortcut={isLocating ? "ON" : undefined}
        onClick={() => {
          onToggleLocate(fixture.id);
          onClose();
        }}
      >
        {isLocating ? "Stop Locating" : "Locate Fixture"}
      </ContextMenuItem>
      <ContextMenuItem
        testId="patch-ctx-move"
        icon={<Crosshair className="w-3.5 h-3.5 text-ember" />}
        onClick={() => {
          onMoveOnGrid(fixture.id);
          onClose();
        }}
      >
        Move Fixture
      </ContextMenuItem>
      <ContextMenuItem
        testId="patch-ctx-inspect-profile"
        icon={<Layers className="w-3.5 h-3.5" />}
        onClick={() => {
          onInspectProfile(fixture.profile);
          onClose();
        }}
      >
        Inspect Profile in Fixtures
      </ContextMenuItem>
      <ContextMenuItem
        testId="patch-ctx-rig-check"
        icon={<CheckCircle2 className="w-3.5 h-3.5" />}
        onClick={() => {
          onRigCheck(fixture.id);
          onClose();
        }}
      >
        Rig Check Fixture…
      </ContextMenuItem>
      <ContextMenuSeparator />
      {isBatch ? (
        <ContextMenuItem
          testId="patch-ctx-batch-unpatch"
          ariaLabel={`Unpatch ${fixture.name}`}
          icon={<Trash2 className="w-3.5 h-3.5" />}
          danger
          onClick={() => {
            onBatchUnpatch(selectedIds);
            onClose();
          }}
        >
          Unpatch {selectedIds.length} Selected
        </ContextMenuItem>
      ) : (
        <ContextMenuItem
          testId="patch-ctx-unpatch"
          ariaLabel={`Unpatch ${fixture.name}`}
          icon={<Trash2 className="w-3.5 h-3.5" />}
          danger
          onClick={() => {
            onUnpatchSingle(fixture.id);
            onClose();
          }}
        >
          Unpatch
        </ContextMenuItem>
      )}
    </ContextMenu>
  );
}
