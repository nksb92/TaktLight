import {
  ArrowRight,
  Download,
  Pencil,
  Star,
  Trash2,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
} from "../ui";

export interface FixtureCatalogMenuState {
  profileId: string;
  name: string;
  modeName: string | null;
  isCustom: boolean;
  isFavorite: boolean;
  x: number;
  y: number;
}

export interface FixtureCatalogMenuProps {
  menu: FixtureCatalogMenuState | null;
  onClose: () => void;
  onPatchInShow: (profileId: string, modeName: string | null) => void;
  onToggleFavorite: (profileId: string) => void;
  onEditOrTemplate: (profileId: string, copyOnEdit: boolean) => void;
  onExportJson: (profileId: string) => void;
  onRequestDeleteCustom: (profileId: string, name: string) => void;
}

export function FixtureCatalogMenu({
  menu,
  onClose,
  onPatchInShow,
  onToggleFavorite,
  onEditOrTemplate,
  onExportJson,
  onRequestDeleteCustom,
}: FixtureCatalogMenuProps) {
  if (!menu) return null;

  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      testId={`fixture-catalog-context-menu-${menu.profileId}`}
      minWidthClassName="min-w-[205px]"
      onClose={onClose}
    >
      <ContextMenuItem
        testId="fixture-ctx-patch"
        icon={<ArrowRight className="w-3.5 h-3.5 text-ember" />}
        onClick={() => {
          onPatchInShow(menu.profileId, menu.modeName);
          onClose();
        }}
      >
        Patch in Show
      </ContextMenuItem>
      <ContextMenuItem
        testId="fixture-ctx-favorite"
        icon={
          <Star
            className="w-3.5 h-3.5 text-ember"
            fill={menu.isFavorite ? "currentColor" : "none"}
          />
        }
        onClick={() => {
          onToggleFavorite(menu.profileId);
          onClose();
        }}
      >
        {menu.isFavorite ? "Remove Favorite" : "Add to Favorites"}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        testId="fixture-detail-edit-template-btn"
        icon={<Pencil className="w-3.5 h-3.5" />}
        onClick={() => {
          onEditOrTemplate(menu.profileId, !menu.isCustom);
          onClose();
        }}
      >
        {menu.isCustom ? "Edit Fixture" : "Edit as Template"}
      </ContextMenuItem>
      <ContextMenuItem
        testId="fixture-detail-export-btn"
        icon={<Download className="w-3.5 h-3.5" />}
        onClick={() => {
          onExportJson(menu.profileId);
          onClose();
        }}
      >
        Export JSON
      </ContextMenuItem>
      {menu.isCustom && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            testId="fixture-detail-delete-btn"
            ariaLabel={`Delete ${menu.name}`}
            icon={<Trash2 className="w-3.5 h-3.5" />}
            danger
            onClick={() => {
              onRequestDeleteCustom(menu.profileId, menu.name);
              onClose();
            }}
          >
            Delete
          </ContextMenuItem>
        </>
      )}
    </ContextMenu>
  );
}
