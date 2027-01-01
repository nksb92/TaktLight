import {
  ArrowUpRight,
  Pencil,
  Radio,
  RotateCcw,
  Sliders,
  Square,
  Trash2,
  Type,
} from "lucide-react";
import type {
  LiveFaderDef,
  LiveTabDef,
  LiveTabItemDef,
} from "../../lib/liveControlLogic";
import {
  getDefaultTileSpan,
  getEffectiveTileKind,
} from "../../lib/liveGridLogic";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
} from "../ui";

export interface LiveGridContextMenuState {
  x: number;
  y: number;
  item?: LiveTabItemDef;
  cell?: { col: number; row: number };
}

export interface LiveGridContextMenuProps {
  ctxMenu: LiveGridContextMenuState;
  fohShowLock: boolean;
  editMode: boolean;
  otherPages: readonly LiveTabDef[];
  faderById: Map<string, LiveFaderDef>;
  onClose: () => void;
  onResetFader: (faderId: string, defaultVal: number) => void;
  onConvertSceneToFader: (item: LiveTabItemDef) => void;
  onConvertFaderToScene: (item: LiveTabItemDef) => void;
  onEditFaderDef: (fader: LiveFaderDef) => void;
  onBindMidiFader: (faderId: string) => void;
  onEditLabel: (itemId: string) => void;
  onEditInInspector: (itemId: string) => void;
  onSendItemToPage: (targetPageId: string, clonedItem: LiveTabItemDef) => void;
  onRemoveItem: (itemId: string) => void;
  onAddLabelAtCell: (cell?: { col: number; row: number }) => void;
  onAddFaderAtCell: (cell: { col: number; row: number } | null) => void;
  onToggleEditMode: (next: boolean) => void;
  onPopOutPage?: () => void;
}

export function LiveGridContextMenu({
  ctxMenu,
  fohShowLock,
  editMode,
  otherPages,
  faderById,
  onClose,
  onResetFader,
  onConvertSceneToFader,
  onConvertFaderToScene,
  onEditFaderDef,
  onBindMidiFader,
  onEditLabel,
  onEditInInspector,
  onSendItemToPage,
  onRemoveItem,
  onAddLabelAtCell,
  onAddFaderAtCell,
  onToggleEditMode,
  onPopOutPage,
}: LiveGridContextMenuProps) {
  return (
    <ContextMenu
      x={ctxMenu.x}
      y={ctxMenu.y}
      testId={
        ctxMenu.item
          ? `live-tile-context-menu-${ctxMenu.item.id}`
          : "live-surface-context-menu"
      }
      onClose={onClose}
    >
      {ctxMenu.item ? (
        (() => {
          const target = ctxMenu.item;
          const kind = getEffectiveTileKind(target);
          const fader =
            kind === "fader" && target.fader_id
              ? faderById.get(target.fader_id) ?? null
              : null;
          return (
            <>
              {kind === "fader" && fader && (
                <ContextMenuItem
                  testId={`reset-live-fader-${fader.id}`}
                  icon={<RotateCcw className="w-3.5 h-3.5" />}
                  shortcut="Dbl-Click"
                  onClick={() => {
                    const defVal =
                      fader.source.kind === "group_dimmer" ? 1.0 : 0.0;
                    onResetFader(fader.id, defVal);
                    onClose();
                  }}
                >
                  Reset Level
                </ContextMenuItem>
              )}

              {!fohShowLock && (
                <>
                  {kind === "scene" && (
                    <ContextMenuItem
                      testId={`live-pad-ctx-display-fader-${target.scene_id}`}
                      icon={<Sliders className="w-3.5 h-3.5" />}
                      onClick={() => {
                        onConvertSceneToFader(target);
                        onClose();
                      }}
                    >
                      Convert to Fader
                    </ContextMenuItem>
                  )}
                  {kind === "fader" && fader && (
                    <>
                      <ContextMenuItem
                        testId={`edit-live-fader-${fader.id}`}
                        icon={<Pencil className="w-3.5 h-3.5" />}
                        onClick={() => {
                          onEditFaderDef(fader);
                          onClose();
                        }}
                      >
                        Edit Fader…
                      </ContextMenuItem>
                      <ContextMenuItem
                        testId={`midi-bind-live-fader-${fader.id}`}
                        icon={<Radio className="w-3.5 h-3.5" />}
                        onClick={() => {
                          onBindMidiFader(fader.id);
                          onClose();
                        }}
                      >
                        Bind MIDI…
                      </ContextMenuItem>
                      {fader.source.kind === "scene_intensity" && (
                        <ContextMenuItem
                          testId={`live-fader-ctx-to-pad-${fader.id}`}
                          icon={<Square className="w-3.5 h-3.5" />}
                          onClick={() => {
                            onConvertFaderToScene(target);
                            onClose();
                          }}
                        >
                          Convert to Pad
                        </ContextMenuItem>
                      )}
                    </>
                  )}
                  {kind === "label" && (
                    <ContextMenuItem
                      testId={`live-label-ctx-edit-${target.id}`}
                      icon={<Pencil className="w-3.5 h-3.5" />}
                      onClick={() => {
                        onEditLabel(target.id);
                        onClose();
                      }}
                    >
                      Edit Label
                    </ContextMenuItem>
                  )}
                  {kind !== "label" && (
                    <ContextMenuItem
                      testId={`live-tile-ctx-edit-${target.id}`}
                      icon={<Pencil className="w-3.5 h-3.5" />}
                      onClick={() => {
                        onEditInInspector(target.id);
                        onClose();
                      }}
                    >
                      Edit in Inspector
                    </ContextMenuItem>
                  )}

                  {otherPages.length > 0 && (
                    <>
                      <ContextMenuSeparator />
                      <ContextMenuLabel>Send to Page</ContextMenuLabel>
                      {otherPages.map((p) => (
                        <ContextMenuItem
                          key={p.id}
                          testId={`live-pad-ctx-send-tab-${p.id}`}
                          onClick={() => {
                            const def = getDefaultTileSpan(kind);
                            onSendItemToPage(p.id, {
                              ...target,
                              id: `ti_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                              col: undefined,
                              row: undefined,
                              col_span: target.col_span ?? def.colSpan,
                              row_span: target.row_span ?? def.rowSpan,
                            });
                            onClose();
                          }}
                        >
                          → {p.name}
                        </ContextMenuItem>
                      ))}
                    </>
                  )}

                  <ContextMenuSeparator />
                  <ContextMenuItem
                    testId={`live-tile-ctx-remove-${target.id}`}
                    icon={<Trash2 className="w-3.5 h-3.5" />}
                    danger
                    onClick={() => {
                      onRemoveItem(target.id);
                      onClose();
                    }}
                  >
                    Remove from Page
                  </ContextMenuItem>
                </>
              )}
            </>
          );
        })()
      ) : (
        <>
          {!fohShowLock && (
            <>
              <ContextMenuItem
                testId="live-ctx-add-label"
                icon={<Type className="w-3.5 h-3.5" />}
                onClick={() => {
                  onAddLabelAtCell(ctxMenu.cell);
                  onClose();
                }}
              >
                Add Label Here
              </ContextMenuItem>
              <ContextMenuItem
                testId="live-ctx-add-fader"
                icon={<Sliders className="w-3.5 h-3.5" />}
                onClick={() => {
                  onAddFaderAtCell(ctxMenu.cell ?? null);
                  onClose();
                }}
              >
                Add Live Fader Here…
              </ContextMenuItem>
              <ContextMenuItem
                testId="live-ctx-toggle-edit"
                icon={<Pencil className="w-3.5 h-3.5" />}
                onClick={() => {
                  onToggleEditMode(!editMode);
                  onClose();
                }}
              >
                {editMode ? "Done Editing" : "Edit Page Layout"}
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          {onPopOutPage && (
            <ContextMenuItem
              testId="live-ctx-popout"
              icon={<ArrowUpRight className="w-3.5 h-3.5" />}
              onClick={() => {
                onClose();
                onPopOutPage();
              }}
            >
              Pop Out Page
            </ContextMenuItem>
          )}
        </>
      )}
    </ContextMenu>
  );
}
