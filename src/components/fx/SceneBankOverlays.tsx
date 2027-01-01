import { Pause } from "lucide-react";
import {
ENERGY_TIERS,
formatEnergyTierShortLabel
} from "../../lib/liveControlLogic";
import { ColorPaletteBuilderModal } from "../ColorPaletteBuilderModal";
import { ConfirmModal } from "../ConfirmModal";
import { Switch } from "../Switch";
import {
ContextMenu,
ContextMenuItem,
ContextMenuSeparator,
} from "../ui";
import {
BANK_COLOR_PRESETS,
BANK_COLOR_ROLE_BADGE,
BANK_ENERGY_BADGE
} from "./sceneFxHelpers";
import type { SceneFxEditorApi } from "./useSceneFxEditor";


export function SceneBankOverlays({ editor }: { editor: SceneFxEditorApi }) {
  const {
    showState,
    stackableBanks,
    bankColors,
    bankEnergyTiers,
    autopilotColorBanks,
    flashSceneIds,
    deleteScene,
    upsertScene,
    deleteSceneBank,
    releaseBankScenes,
    toggleBankStackable,
    setBankColor,
    setBankAutoPilotRole,
    duplicateScene,
    toggleSceneFlashMode,
    paletteBuilderOpen,
    setPaletteBuilderOpen,
    setRenamingBank,
    setRenameBankValue,
    setRenamingSceneId,
    setRenameSceneValue,
    bankContextMenu,
    setBankContextMenu,
    sceneContextMenu,
    setSceneContextMenu,
    pendingDeleteBank,
    setPendingDeleteBank,
    fxPaletteRef,
    setFxPaletteRef,
    setFxInlineColors,
    syncSelectedSceneBlock,
  } = editor;

  return (
    <>
      {/* Right-Click Context Menu: Bank Options (Stop Active / Stackable / Rename / Role / Color / Delete) */}
      {bankContextMenu && (
        <ContextMenu
          x={bankContextMenu.x}
          y={bankContextMenu.y}
          testId={`bank-context-menu-${bankContextMenu.bank}`}
          minWidthClassName="min-w-[225px]"
          onClose={() => setBankContextMenu(null)}
        >
          <ContextMenuItem
            testId={`bank-ctx-stop-${bankContextMenu.bank}`}
            title={`Stop active scenes in ${bankContextMenu.bank}`}
            icon={<Pause className="w-3.5 h-3.5" />}
            onClick={() => {
              void releaseBankScenes(bankContextMenu.bank);
              setBankContextMenu(null);
            }}
          >
            Stop Active Scenes
          </ContextMenuItem>
          <ContextMenuSeparator />
          <div
            data-testid={`bank-ctx-stackable-${bankContextMenu.bank}`}
            onClick={() => {
              toggleBankStackable(bankContextMenu.bank);
              setBankContextMenu(null);
            }}
            className="h-7 w-full px-3 text-left flex items-center justify-between gap-2 text-mist hover:bg-ink cursor-pointer"
          >
            <span>Allow Multiple / Stackable</span>
            <Switch
              ariaLabel={`Allow Multiple / Stackable for ${bankContextMenu.bank}`}
              checked={Boolean(stackableBanks[bankContextMenu.bank])}
              onChange={() => {
                toggleBankStackable(bankContextMenu.bank);
                setBankContextMenu(null);
              }}
            />
          </div>
          <ContextMenuItem
            onClick={() => {
              setRenamingBank(bankContextMenu.bank);
              setRenameBankValue(bankContextMenu.bank);
              setBankContextMenu(null);
            }}
          >
            Rename Bank
          </ContextMenuItem>
          <div className="px-3 py-1.5 border-t border-steel/50 flex flex-col gap-1.5">
            <span className="text-[10px] text-fog">
              Auto-Pilot Role (FX Tier or Color)
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                data-testid={`bank-ctx-energy-${bankContextMenu.bank}-none`}
                onClick={() => {
                  setBankAutoPilotRole(bankContextMenu.bank, null);
                  setBankContextMenu(null);
                }}
                className={`px-1.5 py-0.5 rounded border text-[10px] transition-colors ${
                  !bankEnergyTiers[bankContextMenu.bank] &&
                  !autopilotColorBanks.includes(bankContextMenu.bank)
                    ? "bg-pine/25 border-pine text-frost font-semibold"
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                Off
              </button>
              {ENERGY_TIERS.map((tier) => {
                const selected =
                  bankEnergyTiers[bankContextMenu.bank] === tier &&
                  !autopilotColorBanks.includes(bankContextMenu.bank);
                return (
                  <button
                    key={tier}
                    type="button"
                    data-testid={`bank-ctx-energy-${bankContextMenu.bank}-${tier}`}
                    onClick={() => {
                      setBankAutoPilotRole(bankContextMenu.bank, tier);
                      setBankContextMenu(null);
                    }}
                    className={`px-1.5 py-0.5 rounded border text-[10px] uppercase transition-colors ${
                      selected
                        ? `${BANK_ENERGY_BADGE[tier]} font-semibold`
                        : "bg-ink border-steel text-fog hover:text-mist"
                    }`}
                  >
                    {formatEnergyTierShortLabel(tier)}
                  </button>
                );
              })}
              <button
                type="button"
                data-testid={`bank-ctx-energy-${bankContextMenu.bank}-color`}
                onClick={() => {
                  setBankAutoPilotRole(bankContextMenu.bank, "color");
                  setBankContextMenu(null);
                }}
                className={`px-1.5 py-0.5 rounded border text-[10px] uppercase transition-colors ${
                  autopilotColorBanks.includes(bankContextMenu.bank)
                    ? `${BANK_COLOR_ROLE_BADGE} font-semibold`
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                Color
              </button>
            </div>
          </div>
          <div className="px-3 py-1.5 border-t border-steel/50 flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-fog">Bank Color</span>
              {bankColors[bankContextMenu.bank] && (
                <button
                  type="button"
                  data-testid={`bank-color-reset-${bankContextMenu.bank}`}
                  onClick={() => {
                    setBankColor(bankContextMenu.bank, null);
                  }}
                  className="text-[10px] text-fog hover:text-frost underline"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {BANK_COLOR_PRESETS.map((hex) => {
                const isSelected =
                  bankColors[bankContextMenu.bank]?.toLowerCase() ===
                  hex.toLowerCase();
                return (
                  <button
                    key={hex}
                    type="button"
                    data-testid={`bank-color-swatch-${bankContextMenu.bank}-${hex}`}
                    onClick={() => {
                      setBankColor(bankContextMenu.bank, hex);
                      setBankContextMenu(null);
                    }}
                    title={`Set bank color ${hex}`}
                    style={{ backgroundColor: hex }}
                    className={`w-4 h-4 rounded-sm border transition-transform hover:scale-110 ${
                      isSelected
                        ? "border-frost ring-1 ring-frost"
                        : "border-pitch"
                    }`}
                  />
                );
              })}
              <label
                title="Custom Bank Color"
                className="w-4 h-4 rounded-sm border border-steel bg-ink flex items-center justify-center cursor-pointer overflow-hidden hover:border-frost"
              >
                <input
                  type="color"
                  aria-label={`Custom color for ${bankContextMenu.bank}`}
                  data-testid={`bank-color-picker-${bankContextMenu.bank}`}
                  value={bankColors[bankContextMenu.bank] ?? "#FBBF24"}
                  onChange={(e) => {
                    setBankColor(bankContextMenu.bank, e.target.value);
                  }}
                  className="w-6 h-6 cursor-pointer border-0 bg-transparent p-0"
                />
              </label>
            </div>
          </div>
          <ContextMenuSeparator />
          <ContextMenuItem
            testId={`delete-bank-${bankContextMenu.bank}`}
            danger
            onClick={() => {
              const targetBank = bankContextMenu.bank;
              setBankContextMenu(null);
              const countInBank = showState.scenes.filter(
                (s) => (s.bank ?? "Bank 1") === targetBank,
              ).length;
              if (countInBank > 0) {
                setPendingDeleteBank(targetBank);
              } else {
                void deleteSceneBank(targetBank);
              }
            }}
          >
            Delete Bank
          </ContextMenuItem>
        </ContextMenu>
      )}

      {/* Right-Click Context Menu: Scene Options */}
      {sceneContextMenu && (
        <ContextMenu
          x={sceneContextMenu.x}
          y={sceneContextMenu.y}
          testId={`scene-context-menu-${sceneContextMenu.sceneId}`}
          onClose={() => setSceneContextMenu(null)}
        >
          <ContextMenuItem
            onClick={() => {
              const target = showState.scenes.find(
                (s) => s.id === sceneContextMenu.sceneId,
              );
              if (target) {
                setRenamingSceneId(target.id);
                setRenameSceneValue(target.name);
              }
              setSceneContextMenu(null);
            }}
          >
            Rename Scene
          </ContextMenuItem>
          <ContextMenuItem
            shortcut={
              <span className="text-ember">
                {flashSceneIds[sceneContextMenu.sceneId] ? "ON" : "OFF"}
              </span>
            }
            onClick={() => {
              toggleSceneFlashMode(sceneContextMenu.sceneId);
              setSceneContextMenu(null);
            }}
          >
            Momentary Flash
          </ContextMenuItem>
          {(() => {
            const target = showState.scenes.find(
              (s) => s.id === sceneContextMenu.sceneId,
            );
            if (!target) return null;
            const isOverride = (target.priority ?? 5) >= 8;
            return (
              <ContextMenuItem
                testId={`scene-ctx-override-${target.id}`}
                shortcut={
                  <span className="text-ember">
                    {isOverride ? `P${target.priority}` : "OFF"}
                  </span>
                }
                onClick={() => {
                  void upsertScene({
                    ...target,
                    priority: isOverride ? 5 : 8,
                  });
                  setSceneContextMenu(null);
                }}
              >
                Override Priority (P8)
              </ContextMenuItem>
            );
          })()}
          <ContextMenuItem
            onClick={() => {
              void duplicateScene(sceneContextMenu.sceneId);
              setSceneContextMenu(null);
            }}
          >
            Duplicate Scene
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            danger
            onClick={() => {
              void deleteScene(sceneContextMenu.sceneId);
              setSceneContextMenu(null);
            }}
          >
            Delete Scene
          </ContextMenuItem>
        </ContextMenu>
      )}

      <ColorPaletteBuilderModal
        open={paletteBuilderOpen}
        initialPaletteId={fxPaletteRef}
        onClose={() => setPaletteBuilderOpen(false)}
        onSaved={(pal) => {
          const stops = [...(pal.colors ?? [pal.hex_start, pal.hex_end])];
          setFxPaletteRef(pal.id);
          setFxInlineColors(stops);
          void syncSelectedSceneBlock({
            paletteRef: pal.id,
            inlineColors: stops,
          });
        }}
      />

      <ConfirmModal
        open={pendingDeleteBank !== null}
        title={`Delete Bank "${pendingDeleteBank ?? ""}"?`}
        message={`This bank contains ${showState.scenes.filter((s) => (s.bank ?? "Bank 1") === pendingDeleteBank).length} scene(s) that will be removed or reassigned. You can undo afterward with Ctrl+Z.`}
        confirmLabel="Delete Bank"
        onCancel={() => setPendingDeleteBank(null)}
        onConfirm={() => {
          const b = pendingDeleteBank;
          setPendingDeleteBank(null);
          if (b) void deleteSceneBank(b);
        }}
      />
    </>
  );
}
